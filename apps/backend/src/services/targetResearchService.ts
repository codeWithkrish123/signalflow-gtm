import { z } from 'zod';
import {
  Company,
  ContactPerson,
  Dossier,
  ICPProfile,
  JobStep,
  SignalItem,
  TechObservation,
  calculateDossierScores,
} from '@signalflow/shared';
import { targetAccountRepository, TargetAccountRecord } from '../db/repositories/targetAccountRepository.js';
import { portfolioRepository, CompanyPortfolioRecord } from '../db/repositories/portfolioRepository.js';
import { icpRepository } from '../db/repositories/icpRepository.js';
import { atsJobProber, ExtractedJobPosting } from './atsJobProber.js';
import { credentialVault } from './credentialVault.js';
import { probeDomainDns } from './dnsDetector.js';
import { probeDomainHttp } from './httpFingerprinter.js';
import { EvidenceValidator, ValidatedEvidenceItem } from './evidenceValidator.js';
import { guildsAdapter } from './guildsAdapter.js';
import { ByokConfigurationRequiredError } from './byokReadinessService.js';
import { safeFetch } from './safeFetch.js';
import { fetchApolloData } from './adapters/apolloAdapter.js';
import { fetchHunterEmails } from './adapters/hunterAdapter.js';
import { scrapeFirecrawlInsights } from './adapters/firecrawlAdapter.js';
import { fetchTavilyCompanySignals } from './adapters/tavilyAdapter.js';
import { normalizeAndValidateDomain, parseWorkspaceId } from '../utils/validation.js';
import { extractJsonObject } from '../utils/jsonExtract.js';
import { resolveCompanyLogoUrl } from '../utils/companyLogo.js';
import {
  OptionalLlmStringSchema,
  NormalizedEvidenceCategorySchema,
  NormalizedFactVsInferenceSchema,
  coerceOptionalString,
  coerceStringValue,
  formatZodContractError,
  llmStringArraySchema,
  percentScoreSchema,
  preprocessEvidenceArray,
  preprocessRejectedClaimsArray,
} from '../utils/llmSchema.js';

export type TargetGuildsRunSummary = {
  guildName: string;
  status: 'pending' | 'active' | 'completed' | 'partial' | 'failed' | 'unavailable';
  response?: string;
  error?: string;
  agents: Array<{
    agentName: string;
    agentId?: string;
    runId?: string;
    status: 'pending' | 'active' | 'completed' | 'failed' | 'unavailable';
    response?: string;
    structured?: Record<string, any>;
    error?: string;
  }>;
};

export interface TargetResearchParams {
  domain: string;
  name?: string;
  industry?: string;
  workspaceId?: string;
  campaignId?: string;
  icpOverride?: Partial<ICPProfile>;
  forceRefresh?: boolean;
  onProgress?: (update: {
    step: JobStep;
    stepNumber: number;
    totalSteps: number;
    message: string;
    guildsRun?: TargetGuildsRunSummary;
  }) => void;
}

export interface TargetResearchResult {
  dossier: Dossier;
  targetAccount: TargetAccountRecord;
  guildsRun: TargetGuildsRunSummary;
}

const TargetResearcherEvidenceItemSchema = z.preprocess(
  (entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const obj = { ...(entry as Record<string, unknown>) };
    const claim = coerceStringValue(obj.claim ?? obj.summary ?? obj.title);
    const title = coerceOptionalString(obj.title) || (claim ? claim.slice(0, 80) : undefined);
    return { ...obj, claim, title };
  },
  z.object({
    category: NormalizedEvidenceCategorySchema,
    title: z.string().min(2),
    claim: z.string().min(3),
    sourceUrl: z.string().url(),
    publicationDate: OptionalLlmStringSchema,
    isFactVsInference: NormalizedFactVsInferenceSchema,
    confidenceScore: percentScoreSchema(80),
  })
);

const TargetResearcherSchema = z.object({
  name: OptionalLlmStringSchema,
  industry: OptionalLlmStringSchema,
  description: z.preprocess((v) => coerceStringValue(v) || 'Target company intelligence profile', z.string().min(1)),
  headquarters: OptionalLlmStringSchema,
  employeeRange: OptionalLlmStringSchema,
  keyOfferings: llmStringArraySchema(0),
  evidence: z.preprocess(preprocessEvidenceArray, z.array(TargetResearcherEvidenceItemSchema)).default([]),
});

const TargetDecisionMakerSchema = z.object({
  prioritizedNames: llmStringArraySchema(0),
  recommendedBuyerPersonas: llmStringArraySchema(0),
  hiringIntentHighlights: llmStringArraySchema(0),
  contactGapReason: OptionalLlmStringSchema,
});

const TargetReviewerSchema = z.object({
  approvedClaims: z
    .preprocess(
      preprocessEvidenceArray,
      z.array(
        z.object({
          title: OptionalLlmStringSchema,
          claim: z.string().min(3),
          sourceUrl: z.string().url(),
          classification: NormalizedFactVsInferenceSchema,
          confidenceScore: percentScoreSchema(80),
        })
      )
    )
    .default([]),
  rejectedClaims: z
    .preprocess(
      preprocessRejectedClaimsArray,
      z.array(
        z.object({
          claim: z.string(),
          reason: z.string(),
        })
      )
    )
    .default([]),
  relevanceNotes: llmStringArraySchema(0),
});

const TargetScoutSchema = z.object({
  fitRationale: llmStringArraySchema(0),
  recommendedAngle: z.preprocess((v) => coerceStringValue(v), z.string().min(3)),
  outreachEmail: z.object({
    subject: z.preprocess((v) => coerceStringValue(v), z.string().min(2)),
    hook: z.preprocess((v) => coerceStringValue(v), z.string().min(2)),
    body: z.preprocess((v) => coerceStringValue(v), z.string().min(5)),
    callToAction: z.preprocess((v) => coerceStringValue(v), z.string().min(2)),
  }),
  disqualificationFlags: llmStringArraySchema(0),
});

function stripHtmlTags(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function defaultBrandName(cleanDomain: string, candidateName?: string): string {
  if (candidateName && candidateName.trim().length > 1) return candidateName.trim();
  const base = cleanDomain.replace(/^www\./i, '').split('.')[0] || cleanDomain;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

export function detectApolloOrgMismatch(
  cleanDomain: string,
  webTitle: string,
  apolloPartial?: { name?: string; websiteUrl?: string; description?: string },
  hintName?: string
): { mismatched: boolean; reason?: string } {
  if (!apolloPartial?.name) return { mismatched: false };

  const rootHost = cleanDomain.replace(/^www\./i, '').toLowerCase();
  const domainTokens = rootHost
    .split('.')[0]!
    .split(/[-_]/)
    .filter((t) => t.length >= 3);

  if (apolloPartial.websiteUrl) {
    try {
      const apolloHost = new URL(
        apolloPartial.websiteUrl.startsWith('http')
          ? apolloPartial.websiteUrl
          : `https://${apolloPartial.websiteUrl}`
      ).hostname
        .replace(/^www\./i, '')
        .toLowerCase();
      if (apolloHost && apolloHost !== rootHost && !apolloHost.endsWith(`.${rootHost}`) && !rootHost.endsWith(`.${apolloHost}`)) {
        return {
          mismatched: true,
          reason: `Apollo website "${apolloHost}" does not match target domain "${rootHost}".`,
        };
      }
    } catch {
      // ignore invalid URL
    }
  }

  const hay = `${apolloPartial.name} ${apolloPartial.description || ''}`.toLowerCase();
  const titleLower = webTitle.toLowerCase();
  const hintLower = (hintName || '').toLowerCase();
  const titleMatchesDomain = domainTokens.some((tok) => titleLower.includes(tok));
  const hintMatchesDomain = domainTokens.some((tok) => hintLower.includes(tok));
  const apolloMatchesDomain = domainTokens.some((tok) => hay.includes(tok));

  if ((titleMatchesDomain || hintMatchesDomain) && !apolloMatchesDomain) {
    return {
      mismatched: true,
      reason: `Apollo org "${apolloPartial.name}" does not match target brand "${hintName || webTitle || rootHost}".`,
    };
  }

  return { mismatched: false };
}

function deduplicateContacts(contacts: ContactPerson[]): ContactPerson[] {
  const seen = new Map<string, ContactPerson>();
  for (const c of contacts) {
    const email = c.contactPoints?.find((p) => p.type === 'email')?.value?.toLowerCase();
    const key = email || `${c.fullName.toLowerCase()}:${c.title.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.set(key, c);
    }
  }
  return Array.from(seen.values());
}

function buildDiagnosticSummary(params: {
  apolloResult: Awaited<ReturnType<typeof fetchApolloData>>;
  hunterResult: Awaited<ReturnType<typeof fetchHunterEmails>>;
  firecrawlResult: { markdown?: string; homepageMarkdown?: string; error?: { message: string } };
  jobsCount: number;
  newsCount: number;
}): Record<string, any> {
  return {
    apolloOrg: params.apolloResult.orgError
      ? { status: 'BLOCKED', error: params.apolloResult.orgError.message }
      : { status: params.apolloResult.source === 'apollo' ? 'CONNECTED' : 'FALLBACK_WEBSITE', error: null },
    apolloPeople: params.apolloResult.peopleError
      ? { status: 'BLOCKED', error: params.apolloResult.peopleError.message }
      : {
          status: params.apolloResult.contacts.length > 0 ? 'CONNECTED' : 'EMPTY',
          count: params.apolloResult.contacts.length,
          error: null,
        },
    hunter: params.hunterResult.error
      ? { status: 'BLOCKED', error: params.hunterResult.error.message }
      : {
          status: 'CONNECTED',
          pattern: params.hunterResult.pattern || null,
          count: params.hunterResult.contacts.length,
          error: null,
        },
    firecrawl: params.firecrawlResult.error
      ? { status: 'BLOCKED', error: params.firecrawlResult.error.message }
      : {
          status:
            params.firecrawlResult.homepageMarkdown || params.firecrawlResult.markdown
              ? 'CONNECTED'
              : 'UNAVAILABLE',
          error: null,
        },
    atsJobs: { status: params.jobsCount > 0 ? 'CONNECTED' : 'EMPTY', count: params.jobsCount },
    searchSignals: { status: params.newsCount > 0 ? 'CONNECTED' : 'EMPTY', count: params.newsCount },
  };
}

export class TargetResearchService {
  public async researchAndPersistTarget(params: TargetResearchParams): Promise<TargetResearchResult> {
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const cleanDomain = normalizeAndValidateDomain(params.domain);
    const provisionalName = defaultBrandName(cleanDomain, params.name);
    const runId = `tgt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const websiteUrl = `https://${cleanDomain}`;
    const totalSteps = 5;

    await credentialVault.hydrateWorkspace(workspaceId);
    const llmEnabled = guildsAdapter.canExecuteLlm(workspaceId);

    const guildsRun: TargetGuildsRunSummary = {
      guildName: guildsAdapter.shouldUseDirectByok(workspaceId) ? 'byok-direct-llm' : 'gtm-research-guild',
      status: llmEnabled ? 'active' : 'unavailable',
      agents: [
        { agentName: 'firmographic-analyst', status: llmEnabled ? 'pending' : 'unavailable' },
        { agentName: 'buying-signal-tracker', status: llmEnabled ? 'pending' : 'unavailable' },
        { agentName: 'dossier-architect', status: llmEnabled ? 'pending' : 'unavailable' },
        { agentName: 'gtm-scout', status: llmEnabled ? 'pending' : 'unavailable' },
      ],
    };

    const emit = (step: JobStep, stepNumber: number, message: string) => {
      params.onProgress?.({
        step,
        stepNumber,
        totalSteps,
        message,
        guildsRun: {
          ...guildsRun,
          agents: guildsRun.agents.map((a) => ({ ...a })),
        },
      });
    };

    // Load active ICP & seller company context
    const [activeIcpRow, userCompany] = await Promise.all([
      icpRepository.getActiveIcp(workspaceId),
      portfolioRepository.getUserCompany(workspaceId),
    ]);

    const resolvedIcp: ICPProfile = {
      name: activeIcpRow?.name || params.icpOverride?.name || 'Approved Target ICP',
      serviceOffering:
        params.icpOverride?.serviceOffering ||
        activeIcpRow?.service_offering ||
        userCompany?.description ||
        'B2B workflow & intelligence software',
      targetIndustries:
        params.icpOverride?.targetIndustries || activeIcpRow?.target_industries || ['B2B SaaS', 'Technology'],
      targetEmployeeRange:
        params.icpOverride?.targetEmployeeRange ||
        activeIcpRow?.target_employee_ranges || ['50-200', '200-500'],
      targetRoles:
        params.icpOverride?.targetRoles ||
        activeIcpRow?.target_roles || ['CTO', 'VP Engineering', 'Head of Data', 'COO'],
      requiredTechnologies:
        params.icpOverride?.requiredTechnologies || activeIcpRow?.required_technologies || [],
      negativeTechnologies:
        params.icpOverride?.negativeTechnologies || activeIcpRow?.negative_technologies || [],
      weightFit: params.icpOverride?.weightFit ?? Number(activeIcpRow?.weight_fit ?? 0.4),
      weightIntent: params.icpOverride?.weightIntent ?? Number(activeIcpRow?.weight_intent ?? 0.6),
    };

    // -------------------------------------------------------------------------
    // STEP 1: Live Provider & Public Web Collection (Hunter, Apollo, ATS, DNS, HTTP, Firecrawl, Tavily/Serper)
    // -------------------------------------------------------------------------
    emit(
      'DNS_AND_FINGERPRINT',
      1,
      `Collecting live signals for ${cleanDomain} (Apollo, Hunter.io, Firecrawl, Tavily/Serper, ATS, DNS/HTTP)...`
    );

    const creds = credentialVault.getCredentials(workspaceId);
    const [
      webResult,
      dnsTechs,
      httpTechs,
      firecrawlResult,
      atsJobs,
      newsSignals,
      apolloResult,
      hunterResult,
    ] = await Promise.all([
      safeFetch(websiteUrl, {
        timeoutMs: 6000,
        maxRedirects: 3,
        maxBytes: 256 * 1024,
        headers: {
          'User-Agent': 'Mozilla/5.0 SignalFlow-TargetResearch/1.0',
          Accept: 'text/html,application/xhtml+xml',
        },
      }).catch(() => null),
      probeDomainDns(cleanDomain).catch(() => []),
      probeDomainHttp(cleanDomain).catch(() => []),
      scrapeFirecrawlInsights(cleanDomain, creds.firecrawlApiKey, { includeHomepage: true }).catch(() => ({
        markdown: undefined,
        homepageMarkdown: undefined,
        detectedInternalTech: [],
        error: undefined,
      })),
      atsJobProber.probeCompanyJobs(cleanDomain, provisionalName).catch(() => []),
      fetchTavilyCompanySignals(provisionalName, cleanDomain, creds.tavilyApiKey, creds.serperApiKey).catch(() => []),
      fetchApolloData(cleanDomain, creds.apolloApiKey).catch((err) => ({
        companyPartial: undefined,
        contacts: [],
        source: 'domain' as const,
        orgError: { status: 0, message: err?.message || 'Apollo lookup failed', endpoint: 'organizations/enrich' },
        peopleError: { status: 0, message: err?.message || 'Apollo people lookup failed', endpoint: 'mixed_people/search' },
      })),
      fetchHunterEmails(cleanDomain, creds.hunterApiKey).catch((err) => ({
        contacts: [],
        source: 'unavailable' as const,
        pattern: undefined,
        error: { status: 0, message: err?.message || 'Hunter lookup failed', endpoint: 'v2/domain-search' },
      })),
    ]);

    let webTitle = '';
    let webDesc = '';
    let webSnippet = '';
    if (webResult?.ok && webResult.text) {
      const html = webResult.text;
      const t = html.match(/<title[^>]*>([^<]+)<\/title>/i);
      const d =
        html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
        html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i);
      webTitle = t?.[1]?.trim() || '';
      webDesc = d?.[1]?.trim() || '';
      webSnippet = stripHtmlTags(html).slice(0, 3000);
    }

    const techMap = new Map<string, TechObservation>();
    for (const tech of [...dnsTechs, ...httpTechs, ...(firecrawlResult.detectedInternalTech || [])]) {
      if (!techMap.has(tech.name)) techMap.set(tech.name, tech);
    }
    const observedTechs = Array.from(techMap.values());
    const rawContacts = deduplicateContacts([...(apolloResult.contacts || []), ...(hunterResult.contacts || [])]);

    const apolloMismatch = detectApolloOrgMismatch(
      cleanDomain,
      webTitle,
      apolloResult.companyPartial,
      provisionalName
    );

    const providerDiagnostics = buildDiagnosticSummary({
      apolloResult,
      hunterResult,
      firecrawlResult,
      jobsCount: atsJobs.length,
      newsCount: newsSignals.length,
    });
    if (apolloMismatch.mismatched) {
      providerDiagnostics.apolloOrg = {
        status: 'MISMATCH_IGNORED',
        error: apolloMismatch.reason,
        ignoredName: apolloResult.companyPartial?.name,
      };
    }

    const trustedApolloOrg = apolloMismatch.mismatched ? undefined : apolloResult.companyPartial;
    const resolvedLogoUrl = resolveCompanyLogoUrl({
      domain: cleanDomain,
      websiteUrl,
      html: webResult?.text,
      apolloLogoUrl: trustedApolloOrg?.logoUrl,
    });

    const jobSignals: SignalItem[] = atsJobs.map((j: ExtractedJobPosting) => ({
      type: 'HIRING',
      title: `Hiring: ${j.title}`,
      summary: `${j.platform} open role${j.department ? ` in ${j.department}` : ''}${j.matchedKeywords.length ? ` matching ${j.matchedKeywords.join(', ')}` : ''}`,
      sourceUrl: j.url || `${websiteUrl}/careers`,
      publisher: j.platform,
      publishedAt: j.postedAt || nowIso,
      discoveredAt: nowIso,
      confidence: 92,
      relevanceScore: j.matchedKeywords.length > 0 ? 92 : 75,
    }));

    const stageTimeoutMs = Math.min(
      120000,
      Math.max(15000, Number.parseInt(process.env.GUILDS_WORKFLOW_STAGE_TIMEOUT_MS || '90000', 10))
    );

    const setAgentState = (
      agentName: string,
      patch: Partial<TargetGuildsRunSummary['agents'][number]>
    ) => {
      guildsRun.agents = guildsRun.agents.map((a) =>
        a.agentName === agentName ? { ...a, ...patch } : a
      );
    };

    // Track whether all 4 Guilds agents succeeded for provenance verification
    let agentFailures = 0;

    // -------------------------------------------------------------------------
    // AGENT 1: firmographic-analyst (Company Intelligence Researcher)
    // -------------------------------------------------------------------------
    let researcherJson: z.infer<typeof TargetResearcherSchema> | null = null;
    if (llmEnabled) {
      setAgentState('firmographic-analyst', { status: 'active' });
      emit('FIRECRAWL_SCRAPE', 2, `[firmographic-analyst] Researching ${cleanDomain} company profile & offerings...`);

      const prompt = `You are the Company Intelligence Researcher for SignalFlow GTM.
Synthesize an accurate profile for target account "${provisionalName}" (${cleanDomain}) from ONLY the retrieved data below.
Return ONLY valid JSON:
{
  "name": string,
  "industry": string,
  "description": string,
  "headquarters": string,
  "employeeRange": string,
  "keyOfferings": string[],
  "evidence": [{ "category": "PRODUCT_LAUNCH" | "TECH_CHANGE" | "HIRING" | "FUNDING" | "GENERAL_NEWS", "title": string, "claim": string, "sourceUrl": string, "publicationDate": string, "isFactVsInference": "FACT" | "INFERENCE", "confidenceScore": number }]
}

Rules:
- Ground every field strictly in the retrieved inputs; use "Not reported" for unknown headquarters/size.
- Apollo data: ${JSON.stringify(apolloResult.companyPartial || {})}
- Website title: ${webTitle || 'Not fetched'}
- Website description: ${webDesc || 'Not fetched'}
- Observed tech stack: ${JSON.stringify(observedTechs.map((t) => t.name))}
- Homepage text excerpt: ${(firecrawlResult.homepageMarkdown || webSnippet).slice(0, 2200)}
- Careers text excerpt: ${(firecrawlResult.markdown || '').slice(0, 1000)}
- Search news: ${JSON.stringify(newsSignals.slice(0, 5).map((s) => ({ title: s.title, summary: s.summary, sourceUrl: s.sourceUrl, publishedAt: s.publishedAt })))}`;

      const exec1 = await guildsAdapter.executeAgentTask({
        agentRole: 'firmographic-analyst',
        requestId: `${runId}_firmographic`,
        workspaceId,
        prompt,
        timeoutMs: stageTimeoutMs,
        taskType: 'TARGET_RESEARCH',
        targetDomain: cleanDomain,
        campaignId: params.campaignId,
      });

      if (exec1.status === 'PASSED' && exec1.text) {
        try {
          researcherJson = TargetResearcherSchema.parse(extractJsonObject(exec1.text));
          setAgentState('firmographic-analyst', {
            status: 'completed',
            agentId: exec1.agentId,
            runId: exec1.guildsRunId,
            response: `${researcherJson.name || provisionalName} (${researcherJson.industry || 'Industry parsed'}): ${researcherJson.description}`,
            structured: researcherJson as Record<string, any>,
          });
        } catch (err: any) {
          agentFailures += 1;
          setAgentState('firmographic-analyst', {
            status: 'failed',
            agentId: exec1.agentId,
            runId: exec1.guildsRunId,
            error: `Schema validation failed: ${err?.message || 'invalid JSON'}`,
          });
        }
      } else {
        agentFailures += 1;
        setAgentState('firmographic-analyst', {
          status: 'failed',
          agentId: exec1.agentId,
          runId: exec1.guildsRunId,
          error: exec1.error || 'Agent execution failed',
        });
      }
    }

    // -------------------------------------------------------------------------
    // AGENT 2: buying-signal-tracker (Decision-Maker Finder)
    // -------------------------------------------------------------------------
    let decisionMakerJson: z.infer<typeof TargetDecisionMakerSchema> | null = null;
    if (llmEnabled) {
      setAgentState('buying-signal-tracker', { status: 'active' });
      emit('LEAD_CONTACTS', 3, `[buying-signal-tracker] Auditing Apollo/Hunter contacts & hiring intent for ${cleanDomain}...`);

      const prompt = `You are the Decision-Maker Finder for SignalFlow GTM.
Analyze ONLY the retrieved Apollo/Hunter contacts, provider status, and ATS job openings below for "${researcherJson?.name || provisionalName}" (${cleanDomain}).
NEVER invent people, names, or email addresses not present in the input contacts.
Return ONLY valid JSON:
{
  "prioritizedNames": string[],
  "recommendedBuyerPersonas": string[],
  "hiringIntentHighlights": string[],
  "contactGapReason": string
}

- Desired ICP Buyer Roles: ${JSON.stringify(resolvedIcp.targetRoles)}
- Retrieved Real Contacts (Apollo + Hunter): ${JSON.stringify(rawContacts.map((c) => ({ fullName: c.fullName, title: c.title, seniority: c.seniority, emailStatus: c.contactPoints?.[0]?.verificationStatus })))}
- Apollo People Status: ${JSON.stringify(providerDiagnostics.apolloPeople)}
- Hunter Status: ${JSON.stringify(providerDiagnostics.hunter)}
- ATS Hiring Signals: ${JSON.stringify(atsJobs.slice(0, 8).map((j) => ({ title: j.title, platform: j.platform, department: j.department, matchedKeywords: j.matchedKeywords })))}`;

      const exec2 = await guildsAdapter.executeAgentTask({
        agentRole: 'buying-signal-tracker',
        requestId: `${runId}_contacts`,
        workspaceId,
        prompt,
        timeoutMs: stageTimeoutMs,
        taskType: 'TARGET_RESEARCH',
        targetDomain: cleanDomain,
        campaignId: params.campaignId,
      });

      if (exec2.status === 'PASSED' && exec2.text) {
        try {
          decisionMakerJson = TargetDecisionMakerSchema.parse(extractJsonObject(exec2.text));
          setAgentState('buying-signal-tracker', {
            status: 'completed',
            agentId: exec2.agentId,
            runId: exec2.guildsRunId,
            response: `Contacts retrieved: ${rawContacts.length}. Target personas: ${decisionMakerJson.recommendedBuyerPersonas.slice(0, 3).join(', ')}. ${decisionMakerJson.contactGapReason || ''}`.trim(),
            structured: decisionMakerJson as Record<string, any>,
          });
        } catch (err: any) {
          agentFailures += 1;
          setAgentState('buying-signal-tracker', {
            status: 'failed',
            agentId: exec2.agentId,
            runId: exec2.guildsRunId,
            error: `Schema validation failed: ${err?.message || 'invalid JSON'}`,
          });
        }
      } else {
        agentFailures += 1;
        setAgentState('buying-signal-tracker', {
          status: 'failed',
          agentId: exec2.agentId,
          runId: exec2.guildsRunId,
          error: exec2.error || 'Agent execution failed',
        });
      }
    }

    // Prioritize contacts strictly from retrieved real contacts (zero invented records)
    let orderedContacts = rawContacts;
    if (decisionMakerJson?.prioritizedNames.length) {
      const rankMap = new Map(
        decisionMakerJson.prioritizedNames.map((n, idx) => [n.toLowerCase().trim(), idx])
      );
      orderedContacts = [...rawContacts].sort((a, b) => {
        const ra = rankMap.get(a.fullName.toLowerCase().trim()) ?? 999;
        const rb = rankMap.get(b.fullName.toLowerCase().trim()) ?? 999;
        return ra - rb;
      });
    }

    // -------------------------------------------------------------------------
    // AGENT 3: dossier-architect (Evidence Reviewer + Deterministic EvidenceValidator)
    // -------------------------------------------------------------------------
    const rawEvidencePool = [
      ...newsSignals.map((n) => ({
        organizationDomain: cleanDomain,
        category: n.type,
        title: n.title,
        claim: `${n.title}${n.summary ? `: ${n.summary}` : ''}`.slice(0, 480),
        sourceUrl: n.sourceUrl,
        sourcePublisher: n.publisher || cleanDomain,
        publicationDate: n.publishedAt || nowIso,
        confidenceScore: n.confidence || 75,
        isFactVsInference: 'FACT' as const,
      })),
      ...jobSignals.map((j) => ({
        organizationDomain: cleanDomain,
        category: 'HIRING' as const,
        title: j.title,
        claim: `${j.title} — ${j.summary}`.slice(0, 480),
        sourceUrl: j.sourceUrl,
        sourcePublisher: j.publisher || 'ATS',
        publicationDate: j.publishedAt || nowIso,
        confidenceScore: 90,
        isFactVsInference: 'FACT' as const,
      })),
      ...(researcherJson?.evidence || []).map((e) => ({
        organizationDomain: cleanDomain,
        category: e.category,
        title: e.title,
        claim: e.claim,
        sourceUrl: e.sourceUrl,
        sourcePublisher: cleanDomain,
        publicationDate: e.publicationDate || nowIso,
        confidenceScore: e.confidenceScore,
        isFactVsInference: e.isFactVsInference,
      })),
    ];

    const deterministicAccepted: ValidatedEvidenceItem[] = [];
    const deterministicRejected: Array<{ claim: string; reason: string }> = [];

    for (const candidate of rawEvidencePool) {
      const check = EvidenceValidator.validateEvidence(candidate as any);
      if (!check.valid || !check.item) {
        deterministicRejected.push({ claim: candidate.claim, reason: check.error || 'Failed validation' });
        continue;
      }
      const netCheck = await EvidenceValidator.verifyRemoteUrl(check.item.sourceUrl);
      if (!netCheck.safe) {
        deterministicRejected.push({ claim: candidate.claim, reason: netCheck.reason || 'Blocked URL' });
        continue;
      }
      deterministicAccepted.push(check.item);
    }
    const dedupAccepted = EvidenceValidator.deduplicateEvidence(deterministicAccepted);

    let reviewerJson: z.infer<typeof TargetReviewerSchema> | null = null;
    if (llmEnabled) {
      setAgentState('dossier-architect', { status: 'active' });
      emit('SEARCH_AND_NEWS', 3, `[dossier-architect] Auditing ${dedupAccepted.length} source claims & filtering unsupported evidence...`);

      const prompt = `You are the Evidence Reviewer for SignalFlow GTM.
Review the evidence candidates and SSRF filter output for "${researcherJson?.name || provisionalName}" (${cleanDomain}).
Return ONLY valid JSON:
{
  "approvedClaims": [{ "title": string, "claim": string, "sourceUrl": string, "classification": "FACT" | "INFERENCE", "confidenceScore": number }],
  "rejectedClaims": [{ "claim": string, "reason": string }],
  "relevanceNotes": string[]
}

Rules:
- Only approve claims with a valid sourceUrl present in the accepted evidence pool.
- Reject duplicates, vague fluff, or unsupported claims.
- Accepted evidence candidates: ${JSON.stringify(dedupAccepted.slice(0, 12))}
- Deterministically rejected items: ${JSON.stringify(deterministicRejected.slice(0, 6))}`;

      const exec3 = await guildsAdapter.executeAgentTask({
        agentRole: 'dossier-architect',
        requestId: `${runId}_reviewer`,
        workspaceId,
        prompt,
        timeoutMs: stageTimeoutMs,
        taskType: 'TARGET_RESEARCH',
        targetDomain: cleanDomain,
        campaignId: params.campaignId,
      });

      if (exec3.status === 'PASSED' && exec3.text) {
        try {
          reviewerJson = TargetReviewerSchema.parse(extractJsonObject(exec3.text));
          setAgentState('dossier-architect', {
            status: 'completed',
            agentId: exec3.agentId,
            runId: exec3.guildsRunId,
            response: `Approved ${reviewerJson.approvedClaims.length} evidence items, rejected ${reviewerJson.rejectedClaims.length + deterministicRejected.length}.`,
            structured: reviewerJson as Record<string, any>,
          });
        } catch (err: any) {
          agentFailures += 1;
          setAgentState('dossier-architect', {
            status: 'failed',
            agentId: exec3.agentId,
            runId: exec3.guildsRunId,
            error: formatZodContractError('Schema validation failed', err),
          });
        }
      } else {
        agentFailures += 1;
        setAgentState('dossier-architect', {
          status: 'failed',
          agentId: exec3.agentId,
          runId: exec3.guildsRunId,
          error: exec3.error || 'Agent execution failed',
        });
      }
    }

    // Enforce SSRF & prompt-injection checks on final approved signals
    const validatedSignals: SignalItem[] = [...jobSignals];
    const seenUrls = new Set(jobSignals.map((j) => j.sourceUrl));

    for (const sig of newsSignals) {
      if (
        !seenUrls.has(sig.sourceUrl) &&
        EvidenceValidator.isSafeUrl(sig.sourceUrl).safe &&
        !EvidenceValidator.containsSuspiciousContent(`${sig.title} ${sig.summary}`)
      ) {
        seenUrls.add(sig.sourceUrl);
        validatedSignals.push(sig);
      }
    }

    for (const appClaim of reviewerJson?.approvedClaims || []) {
      if (
        !seenUrls.has(appClaim.sourceUrl) &&
        EvidenceValidator.isSafeUrl(appClaim.sourceUrl).safe &&
        !EvidenceValidator.containsSuspiciousContent(appClaim.claim)
      ) {
        seenUrls.add(appClaim.sourceUrl);
        validatedSignals.push({
          type: 'GENERAL_NEWS',
          title: appClaim.title || appClaim.claim.slice(0, 72),
          summary: appClaim.claim,
          sourceUrl: appClaim.sourceUrl,
          publisher: cleanDomain,
          publishedAt: nowIso,
          discoveredAt: nowIso,
          confidence: appClaim.confidenceScore,
          relevanceScore: appClaim.classification === 'FACT' ? 85 : 65,
        });
      }
    }

    // -------------------------------------------------------------------------
    // AGENT 4: gtm-scout (ICP Fit Strategist & Grounded Outreach)
    // -------------------------------------------------------------------------
    const resolvedName =
      researcherJson?.name ||
      trustedApolloOrg?.name ||
      provisionalName;
    const resolvedIndustry =
      trustedApolloOrg?.industry ||
      (researcherJson?.industry && !/unknown|not reported/i.test(researcherJson.industry)
        ? researcherJson.industry
        : params.industry) ||
      undefined;
    const resolvedDescription =
      researcherJson?.description ||
      trustedApolloOrg?.description ||
      webDesc ||
      undefined;

    const apolloHq = [
      trustedApolloOrg?.headquarters?.city,
      trustedApolloOrg?.headquarters?.country,
    ]
      .filter(Boolean)
      .join(', ');
    const resolvedHeadquarters =
      apolloHq ||
      (researcherJson?.headquarters && !/not reported|unknown/i.test(researcherJson.headquarters)
        ? researcherJson.headquarters
        : undefined);
    const resolvedEmployeeRange =
      trustedApolloOrg?.employeeRange ||
      (researcherJson?.employeeRange && !/not reported|unknown/i.test(researcherJson.employeeRange)
        ? researcherJson.employeeRange
        : undefined);

    let scoutJson: z.infer<typeof TargetScoutSchema> | null = null;
    if (llmEnabled) {
      setAgentState('gtm-scout', { status: 'active' });
      emit('INTENT_SCORING', 4, `[gtm-scout] Evaluating ${resolvedName} against approved ICP & drafting grounded outreach...`);

      const prompt = `You are the Scout / ICP Strategist for SignalFlow GTM.
Evaluate how well target account "${resolvedName}" (${cleanDomain}) matches the Seller's Approved ICP below, and draft a concise, strictly evidence-grounded sales angle and outreach email.
Return ONLY valid JSON:
{
  "fitRationale": string[],
  "recommendedAngle": string,
  "outreachEmail": { "subject": string, "hook": string, "body": string, "callToAction": string },
  "disqualificationFlags": string[]
}

Rules:
- Ground every claim in the approved signals, ATS job postings, or observed tech below.
- Seller Company: ${JSON.stringify({ name: userCompany?.name, description: userCompany?.description, valuePropositions: userCompany?.value_propositions })}
- Active Approved ICP: ${JSON.stringify(resolvedIcp)}
- Target Profile: ${JSON.stringify({ name: resolvedName, domain: cleanDomain, industry: resolvedIndustry, description: resolvedDescription, headquarters: resolvedHeadquarters, employeeRange: resolvedEmployeeRange, tech: observedTechs.map((t) => t.name) })}
- Verified Signals & Hiring: ${JSON.stringify(validatedSignals.slice(0, 8).map((s) => ({ type: s.type, title: s.title, summary: s.summary })))}
- Primary Real Contact (if available): ${JSON.stringify(orderedContacts[0] ? { fullName: orderedContacts[0].fullName, title: orderedContacts[0].title } : null)}`;

      const exec4 = await guildsAdapter.executeAgentTask({
        agentRole: 'gtm-scout',
        requestId: `${runId}_scout`,
        workspaceId,
        prompt,
        timeoutMs: stageTimeoutMs,
        taskType: 'TARGET_RESEARCH',
        targetDomain: cleanDomain,
        campaignId: params.campaignId,
      });

      if (exec4.status === 'PASSED' && exec4.text) {
        try {
          scoutJson = TargetScoutSchema.parse(extractJsonObject(exec4.text));
          setAgentState('gtm-scout', {
            status: 'completed',
            agentId: exec4.agentId,
            runId: exec4.guildsRunId,
            response: scoutJson.recommendedAngle,
            structured: scoutJson as Record<string, any>,
          });
        } catch (err: any) {
          agentFailures += 1;
          setAgentState('gtm-scout', {
            status: 'failed',
            agentId: exec4.agentId,
            runId: exec4.guildsRunId,
            error: formatZodContractError('Schema validation failed', err),
          });
        }
      } else {
        agentFailures += 1;
        setAgentState('gtm-scout', {
          status: 'failed',
          agentId: exec4.agentId,
          runId: exec4.guildsRunId,
          error: exec4.error || 'Agent execution failed',
        });
      }
    }

    if (llmEnabled) {
      guildsRun.status =
        agentFailures === 0 ? 'completed' : agentFailures < 4 ? 'partial' : 'failed';
      guildsRun.response = guildsRun.agents
        .filter((a) => a.response)
        .map((a) => `${a.agentName}:\n${a.response}`)
        .join('\n\n') || undefined;
    }

    if (!llmEnabled || agentFailures === 4) {
      const firstErr =
        guildsRun.agents.find((a) => a.error)?.error ||
        'Guilds 4-agent pipeline did not execute because no active AI model key is configured.';
      guildsRun.status = llmEnabled ? 'failed' : 'unavailable';
      guildsRun.error = firstErr;
      emit('FAILED', totalSteps, `Guilds agent execution aborted (${firstErr}); unverified data was not saved.`);
      if (!llmEnabled || /no llm provider|not configured|unreachable|not provisioned/i.test(firstErr)) {
        throw new ByokConfigurationRequiredError(['llm'], [firstErr]);
      }
      throw new Error(`Guilds agent research failed (${firstErr}). Verify your BYOK AI Model key & quotas in Settings.`);
    }

    const researchSource =
      llmEnabled && agentFailures === 0
        ? 'GUILDS_4_AGENT'
        : 'PROVIDER_ONLY';

    // -------------------------------------------------------------------------
    // STEP 3: Unified Deterministic Scoring & PostgreSQL Persistence
    // -------------------------------------------------------------------------
    const company: Company = {
      domain: cleanDomain,
      name: resolvedName,
      description: resolvedDescription,
      industry: resolvedIndustry,
      employeeCount: trustedApolloOrg?.employeeCount,
      employeeRange: resolvedEmployeeRange,
      headquarters: trustedApolloOrg?.headquarters || (resolvedHeadquarters ? { city: resolvedHeadquarters } : undefined),
      websiteUrl,
      logoUrl: resolvedLogoUrl,
      linkedinUrl: trustedApolloOrg?.linkedinUrl,
      twitterUrl: trustedApolloOrg?.twitterUrl,
      lastEnrichedAt: nowIso,
    };

    const scores = calculateDossierScores(
      company,
      orderedContacts,
      observedTechs,
      validatedSignals,
      resolvedIcp,
      nowIso
    );

    if (scoutJson) {
      scores.recommendedAngle = scoutJson.recommendedAngle;
      scores.suggestedColdEmail = scoutJson.outreachEmail;
      if (scoutJson.fitRationale.length > 0) {
        scores.fitBreakdown.notes = [...scoutJson.fitRationale, ...scores.fitBreakdown.notes].slice(0, 8);
      }
    }

    const dossier: Dossier = {
      company,
      contacts: orderedContacts,
      technographics: observedTechs,
      signals: validatedSignals,
      scores,
      generatedAt: nowIso,
      researchSource,
      workflowRunId: runId,
      providerDiagnostics: {
        ...providerDiagnostics,
        guilds: {
          guildName: guildsRun.guildName,
          status: guildsRun.status,
          agentsCompleted: guildsRun.agents.filter((a) => a.status === 'completed').length,
          agentsTotal: guildsRun.agents.length,
          agents: guildsRun.agents.map((a) => ({
            agentName: a.agentName,
            agentId: a.agentId,
            runId: a.runId,
            status: a.status,
            response: a.response ? a.response.slice(0, 4000) : undefined,
            structured: a.structured,
            error: a.error,
          })),
        },
        companyLinks: {
          websiteUrl,
          logoUrl: resolvedLogoUrl,
          linkedinUrl: company.linkedinUrl || null,
          twitterUrl: company.twitterUrl || null,
        },
        buyerPersonas: decisionMakerJson?.recommendedBuyerPersonas || [],
        contactGapReason: decisionMakerJson?.contactGapReason || null,
      },
      researchedAt: nowIso,
    };

    const targetPortfolio: CompanyPortfolioRecord = {
      id: `port_tgt_${workspaceId}_${cleanDomain.replace(/[^a-z0-9]/g, '_')}`,
      workspace_id: workspaceId,
      portfolio_type: 'TARGET_PROSPECT',
      domain: cleanDomain,
      name: resolvedName,
      description: resolvedDescription,
      industry: resolvedIndustry,
      employee_count: company.employeeCount,
      employee_range: resolvedEmployeeRange,
      country: company.headquarters?.country,
      city: company.headquarters?.city,
      website_url: websiteUrl,
      logo_url: company.logoUrl,
      products_summary: (researcherJson?.keyOfferings || []).map((offering) => ({
        name: offering,
        category: resolvedIndustry || 'Offering',
        confidence: 0.85,
      })),
      value_propositions: [scores.recommendedAngle],
      customer_pains_solved: atsJobs.slice(0, 6).map((j) => ({
        pain: `Hiring for ${j.title}`,
        keywords: j.matchedKeywords,
      })),
      target_market: {
        fitScore: scores.icpFitScore,
        intentScore: scores.buyingIntentScore,
        priorityScore: scores.priorityScore,
        researchSource,
        workflowRunId: runId,
      },
      verified_facts: (reviewerJson?.approvedClaims || []).slice(0, 8).map((c) => ({
        fact: c.claim,
        source: c.sourceUrl,
        isVerified: c.classification === 'FACT',
      })),
      status: 'ACTIVE',
    };

    const existingAccount = await targetAccountRepository.getAccountByDomain(cleanDomain, workspaceId);
    const accountId =
      existingAccount?.id ||
      `acc_${cleanDomain.replace(/[^a-z0-9]/g, '_')}_${Date.now().toString(36)}`;

    const targetAccount: TargetAccountRecord = {
      id: accountId,
      workspace_id: workspaceId,
      campaign_id: params.campaignId,
      portfolio_id: targetPortfolio.id,
      domain: cleanDomain,
      name: resolvedName,
      industry: resolvedIndustry,
      employee_count: company.employeeCount,
      employee_range: resolvedEmployeeRange,
      fit_score: scores.icpFitScore,
      intent_score: scores.buyingIntentScore,
      confidence_score: scores.dataConfidenceScore,
      priority_score: scores.priorityScore,
      scoring_breakdown: {
        fit: scores.icpFitScore,
        intent: scores.buyingIntentScore,
        confidence: scores.dataConfidenceScore,
        detectedTechCount: observedTechs.length,
        openJobsCount: atsJobs.length,
        contactsCount: orderedContacts.length,
        fitNotes: scores.fitBreakdown.notes,
        intentNotes: scores.intentBreakdown.notes,
        confidenceNotes: scores.confidenceBreakdown.notes,
        fitBreakdown: scores.fitBreakdown,
      },
      scoring_explanations: [
        ...scores.fitBreakdown.notes,
        ...scores.intentBreakdown.notes,
        ...scores.confidenceBreakdown.notes,
      ],
      status: existingAccount?.status || 'DISCOVERED',
      recommended_angle: scores.recommendedAngle,
      personalized_outreach: scores.suggestedColdEmail
        ? JSON.stringify(scores.suggestedColdEmail)
        : undefined,
      research_source: researchSource,
      workflow_run_id: runId,
      company_summary: resolvedDescription || null,
      headquarters: resolvedHeadquarters || null,
      logo_url: resolvedLogoUrl || null,
      provider_diagnostics: dossier.providerDiagnostics || {},
      researched_at: nowIso,
      technographics: observedTechs.map((t) => ({
        category: t.category || 'Other',
        name: t.name,
        confidence: t.confidenceScore ?? 85,
        source: t.detectedVia,
        evidenceSnippet: t.evidence,
      })),
      job_postings: atsJobs,
      contacts: orderedContacts,
      evidence: validatedSignals.map((s) => ({
        type: s.type,
        title: s.title,
        summary: s.summary,
        sourceUrl: s.sourceUrl,
        confidence: Math.min(1, Math.max(0.1, (s.confidence || 80) / 100)),
      })),
    };

    await portfolioRepository.upsertPortfolio(targetPortfolio);
    const savedAccount = await targetAccountRepository.upsertAccount(targetAccount);

    emit(
      'COMPLETED',
      totalSteps,
      `Research complete for ${resolvedName} (${researchSource}). Priority: ${scores.priorityScore}% (Fit ${scores.icpFitScore}%, Intent ${scores.buyingIntentScore}%).`
    );

    return {
      dossier,
      targetAccount: {
        ...targetAccount,
        ...savedAccount,
        technographics: targetAccount.technographics,
        job_postings: targetAccount.job_postings,
        contacts: targetAccount.contacts,
        evidence: targetAccount.evidence,
      },
      guildsRun,
    };
  }
}

export const targetResearchService = new TargetResearchService();
