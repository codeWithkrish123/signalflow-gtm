import { z } from 'zod';
import {
  AccountComparisonResult,
  BuyerReadinessEnum,
  ContactPerson,
  Dossier,
  ICPProfile,
  compareAccounts,
} from '@signalflow/shared';
import { targetAccountRepository, TargetAccountRecord } from '../db/repositories/targetAccountRepository.js';
import { portfolioRepository } from '../db/repositories/portfolioRepository.js';
import { icpRepository } from '../db/repositories/icpRepository.js';
import { searchCampaignRepository } from '../db/repositories/searchCampaignRepository.js';
import { guildsAdapter } from './guildsAdapter.js';
import { credentialVault } from './credentialVault.js';
import { ByokConfigurationRequiredError } from './byokReadinessService.js';
import { parseWorkspaceId } from '../utils/validation.js';
import { extractJsonObject } from '../utils/jsonExtract.js';
import { OptionalLlmStringSchema, coerceStringValue, llmStringArraySchema } from '../utils/llmSchema.js';

const NormalizedBuyerReadinessSchema = z.preprocess((v) => {
  const s = coerceStringValue(v).toUpperCase().replace(/[\s-]+/g, '_');
  const valid = ['ACTIVE_BUYING_EVIDENCE', 'POTENTIAL_NEED', 'STRONG_ICP_MATCH', 'INSUFFICIENT_EVIDENCE'];
  return valid.includes(s) ? s : undefined;
}, BuyerReadinessEnum.optional());

const ScoutBuyerComparisonSchema = z.object({
  comparisonNarrative: z.preprocess((v) => coerceStringValue(v), z.string().min(5)),
  topPickDomain: OptionalLlmStringSchema,
  accounts: z
    .preprocess(
      (v) => (Array.isArray(v) ? v.filter((a) => a && typeof a === 'object') : []),
      z.array(
        z.object({
          domain: z.preprocess((v) => coerceStringValue(v), z.string().min(3)),
          buyerReadiness: NormalizedBuyerReadinessSchema,
          whyTheyNeedProduct: z.preprocess((v) => coerceStringValue(v), z.string().min(5)),
          recommendedOutreachPlay: OptionalLlmStringSchema,
          matchedNeedSignals: llmStringArraySchema(0).optional(),
          missingEvidence: llmStringArraySchema(0).optional(),
        })
      )
    )
    .default([]),
});

export function toDossierFromAccount(account: TargetAccountRecord): Dossier {
  const normalizedContacts: ContactPerson[] = (account.contacts || [])
    .filter((c: any) => c.fullName || c.full_name)
    .map((c: any) => {
      let contactPoints: ContactPerson['contactPoints'] = [];
      if (Array.isArray(c.contactPoints) && c.contactPoints.length > 0) {
        contactPoints = c.contactPoints;
      } else if (c.email) {
        contactPoints = [
          {
            type: 'email',
            value: c.email,
            verificationStatus:
              String(c.email_status || c.verificationStatus || '').toLowerCase() === 'verified'
                ? 'verified'
                : 'unverified',
            source: c.source_provider || c.source || 'Provider',
          },
        ];
      }
      return {
        id: c.id,
        companyDomain: account.domain,
        fullName: c.fullName || c.full_name,
        title: c.title || 'Title not reported',
        seniority: c.seniority || 'Other',
        linkedinUrl: c.linkedinUrl || c.linkedin_url || undefined,
        contactPoints,
        confidenceScore: c.confidenceScore ?? c.confidence_score,
      };
    });

  const signals = [
    ...(account.job_postings || []).map((j: any) => ({
      id: j.id,
      type: 'HIRING' as const,
      title: `Hiring: ${j.title}`,
      summary: j.description_snippet || j.descriptionSnippet || `Open role (${j.ats_platform || j.platform || 'ATS'})`,
      sourceUrl: j.external_url || j.url || `https://${account.domain}/careers`,
      publisher: j.ats_platform || j.platform || 'ATS',
      publishedAt: j.posted_at || j.postedAt || account.researched_at || new Date().toISOString(),
      discoveredAt: j.detected_at || account.researched_at || new Date().toISOString(),
      confidence: 92,
      relevanceScore: 88,
    })),
    ...(account.evidence || []).map((e: any) => ({
      id: e.id,
      type: (e.signal_type || e.type || 'GENERAL_NEWS') as any,
      title: e.title || `Signal for ${account.name}`,
      summary: e.summary || e.title || '',
      sourceUrl: e.source_url || e.url || `https://${account.domain}`,
      publisher: account.name,
      publishedAt: e.discovered_at || account.researched_at || new Date().toISOString(),
      discoveredAt: e.discovered_at || account.researched_at || new Date().toISOString(),
      confidence: Math.round((Number(e.confidence) || 0.85) * 100),
      relevanceScore: 82,
    })),
  ];

  let parsedColdEmail:
    | { subject: string; hook: string; body: string; callToAction: string }
    | undefined;
  if (account.personalized_outreach) {
    try {
      const candidate = JSON.parse(account.personalized_outreach);
      if (candidate && typeof candidate === 'object' && candidate.body) {
        parsedColdEmail = {
          subject: candidate.subject || `Outreach for ${account.name}`,
          hook: candidate.hook || account.recommended_angle || '',
          body: candidate.body,
          callToAction: candidate.callToAction || 'Open to a brief conversation?',
        };
      }
    } catch {
      parsedColdEmail = {
        subject: `Outreach for ${account.name}`,
        hook: account.recommended_angle || '',
        body: account.personalized_outreach,
        callToAction: 'Open to a brief conversation?',
      };
    }
  }

  return {
    company: {
      domain: account.domain,
      name: account.name,
      industry: account.industry,
      employeeCount: account.employee_count,
      employeeRange: account.employee_range,
      headquarters: account.headquarters ? { city: account.headquarters } : undefined,
      websiteUrl: `https://${account.domain}`,
      description: account.company_summary || undefined,
    },
    contacts: normalizedContacts,
    technographics: (account.technographics || [])
      .filter((t: any) => (t.technology_name || t.name) && (t.detection_method || t.detectedVia))
      .map((t: any) => ({
        id: t.id,
        name: t.technology_name || t.name,
        category: (t.category || 'Other') as any,
        status: 'Observed' as const,
        detectedVia: (t.detection_method || t.detectedVia) as any,
        evidence: t.evidence_snippet || t.evidence || 'Observed via web/DNS check',
        confidenceScore: t.confidence_score ?? t.confidenceScore,
        lastSeenAt: t.detected_at || t.lastSeenAt,
      })),
    signals,
    scores: {
      icpFitScore: account.fit_score,
      buyingIntentScore: account.intent_score,
      dataConfidenceScore: account.confidence_score,
      priorityScore: account.priority_score,
      fitBreakdown: {
        ...(account.scoring_breakdown?.fitBreakdown || {}),
        notes: account.scoring_breakdown?.fitNotes || account.scoring_explanations || [],
      },
      intentBreakdown: {
        rawSignalCount: signals.length,
        decayedPoints: account.intent_score,
        topSignals: [],
        notes: account.scoring_breakdown?.intentNotes || [],
      },
      confidenceBreakdown: {
        verifiedEmailRatio:
          normalizedContacts.length > 0
            ? normalizedContacts.filter((c) =>
              c.contactPoints.some((p) => p.type === 'email' && p.verificationStatus === 'verified')
            ).length / normalizedContacts.length
            : undefined,
        notes: account.scoring_breakdown?.confidenceNotes || [],
      },
      recommendedAngle: account.recommended_angle || 'No outreach angle available yet.',
      suggestedColdEmail: parsedColdEmail,
      calculatedAt: account.researched_at || account.created_at || new Date().toISOString(),
      scoringVersion: account.research_source === 'GUILDS_4_AGENT' ? 'guilds-4agent-v2' : 'v2.0-deterministic',
    },
    generatedAt: account.researched_at || account.created_at || new Date().toISOString(),
    researchSource: account.research_source || 'LEGACY_UNVERIFIED',
    workflowRunId: account.workflow_run_id || undefined,
    providerDiagnostics: account.provider_diagnostics || undefined,
    researchedAt: account.researched_at || account.created_at || undefined,
  };
}

export class BuyerComparisonService {
  public async compareDossiersWithBuyerContext(
    dossiers: Dossier[],
    icpOverride?: Partial<ICPProfile>,
    workspaceId: string = 'default',
    options: { requireLlm?: boolean } = {}
  ): Promise<AccountComparisonResult> {
    const ws = parseWorkspaceId(workspaceId);
    await credentialVault.hydrateWorkspace(ws);
    const [activeIcpRow, userCompany] = await Promise.all([
      icpRepository.getActiveIcp(ws),
      portfolioRepository.getUserCompany(ws),
    ]);

    const resolvedIcp: ICPProfile = {
      name: activeIcpRow?.name || icpOverride?.name || 'Active Target ICP',
      serviceOffering:
        icpOverride?.serviceOffering ||
        activeIcpRow?.service_offering ||
        userCompany?.description ||
        'B2B product offering',
      targetIndustries:
        icpOverride?.targetIndustries || activeIcpRow?.target_industries || ['B2B SaaS'],
      targetEmployeeRange:
        icpOverride?.targetEmployeeRange || activeIcpRow?.target_employee_ranges || ['50-200', '200-500'],
      targetRoles:
        icpOverride?.targetRoles || activeIcpRow?.target_roles || ['CTO', 'VP Engineering'],
      requiredTechnologies:
        icpOverride?.requiredTechnologies || activeIcpRow?.required_technologies || [],
      negativeTechnologies:
        icpOverride?.negativeTechnologies || activeIcpRow?.negative_technologies || [],
      weightFit: icpOverride?.weightFit ?? Number(activeIcpRow?.weight_fit ?? 0.4),
      weightIntent: icpOverride?.weightIntent ?? Number(activeIcpRow?.weight_intent ?? 0.6),
    };

    const baseline = compareAccounts(dossiers, resolvedIcp, {
      companyName: userCompany?.name,
      productDescription: userCompany?.description,
      valuePropositions: userCompany?.value_propositions,
    });

    if (baseline.accounts.length === 0) {
      return {
        ...baseline,
        synthesizedBy: 'deterministic',
      };
    }

    if (!guildsAdapter.canExecuteLlm(ws)) {
      if (options.requireLlm) {
        throw new ByokConfigurationRequiredError(
          ['llm'],
          ['AI Model key is missing. Configure an LLM key in BYOK Settings to run Guilds Scout buyer comparisons.']
        );
      }
      return {
        ...baseline,
        synthesizedBy: 'deterministic',
        synthesisNotice: 'Showing ICP-backed deterministic ranking (Guilds/BYOK LLM runtime disabled).',
      };
    }

    const requestId = `cmp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const compactAccounts = baseline.accounts.slice(0, 8).map((item) => ({
      domain: item.domain,
      name: item.dossier.company.name,
      industry: item.dossier.company.industry || 'Unknown',
      employeeRange: item.dossier.company.employeeRange || 'Unknown',
      description: (item.dossier.company.description || '').slice(0, 320),
      icpFitScore: item.dossier.scores.icpFitScore,
      buyingIntentScore: item.dossier.scores.buyingIntentScore,
      priorityScore: item.dossier.scores.priorityScore,
      baselineReadiness: item.buyerReadiness,
      technologies: item.dossier.technographics.slice(0, 6).map((t) => t.name),
      signals: item.dossier.signals.slice(0, 5).map((s) => ({
        type: s.type,
        title: s.title,
        summary: s.summary.slice(0, 140),
      })),
      contactsCount: item.dossier.contacts.length,
      primaryContact: item.recommendedFirstOutreachTarget,
    }));

    const scoutPrompt = `You are gtm-scout (ICP & Buyer Propensity Strategist) for SignalFlow GTM.
Compare the researched target companies below specifically against the Seller's Company & Approved ICP, and explain which company wants or needs our product most right now and why.
Return ONLY a single valid JSON object conforming to:
{
  "comparisonNarrative": string,
  "topPickDomain": string,
  "accounts": [
    {
      "domain": string,
      "buyerReadiness": "ACTIVE_BUYING_EVIDENCE" | "POTENTIAL_NEED" | "STRONG_ICP_MATCH" | "INSUFFICIENT_EVIDENCE",
      "whyTheyNeedProduct": string,
      "recommendedOutreachPlay": string,
      "matchedNeedSignals": string[],
      "missingEvidence": string[]
    }
  ]
}

Rules:
- Distinguish ACTIVE_BUYING_EVIDENCE (direct hiring/pain/migration evidence) from POTENTIAL_NEED and STRONG_ICP_MATCH. NEVER claim a company has confirmed intent to buy if evidence is only firmographic fit or insufficient.
- Ground every claim strictly in the signals & tech stack provided below. Explicitly list evidence gaps in missingEvidence.
- Seller Company: ${JSON.stringify({ name: userCompany?.name, description: userCompany?.description, products: (userCompany?.products_summary || []).slice(0, 3), painsSolved: (userCompany?.customer_pains_solved || []).slice(0, 3), valuePropositions: (userCompany?.value_propositions || []).slice(0, 3) })}
- Approved ICP: ${JSON.stringify(resolvedIcp)}
- Target Accounts to Compare: ${JSON.stringify(compactAccounts)}`;

    const timeoutMs = Math.min(
      60000,
      Math.max(15000, Number.parseInt(process.env.GUILDS_QUERY_PLANNER_TIMEOUT_MS || '40000', 10))
    );

    try {
      const exec = await guildsAdapter.executeAgentTask({
        agentRole: 'gtm-scout',
        requestId,
        prompt: scoutPrompt,
        timeoutMs,
      });

      if (exec.status !== 'PASSED' || !exec.text) {
        if (options.requireLlm) {
          const msg = exec.error || `Guilds Scout unavailable (${exec.status})`;
          if (exec.status === 'BLOCKED' && /no llm provider|not configured|unreachable|not provisioned/i.test(msg)) {
            throw new ByokConfigurationRequiredError(['llm'], [msg]);
          }
          throw new Error(msg);
        }
        return {
          ...baseline,
          synthesizedBy: 'deterministic',
          synthesisNotice:
            exec.error || `Deterministic ranking shown (Guilds Scout status: ${exec.status}).`,
        };
      }

      const parsed = ScoutBuyerComparisonSchema.parse(extractJsonObject(exec.text));
      const scoutByDomain = new Map(
        parsed.accounts.map((a) => [a.domain.toLowerCase().trim(), a])
      );

      const mergedAccounts = baseline.accounts.map((item) => {
        const scoutItem = scoutByDomain.get(item.domain.toLowerCase().trim());
        if (!scoutItem) return item;
        return {
          ...item,
          buyerReadiness: scoutItem.buyerReadiness || item.buyerReadiness,
          whyTheyNeedProduct: scoutItem.whyTheyNeedProduct || item.whyTheyNeedProduct,
          recommendedOutreachPlay:
            scoutItem.recommendedOutreachPlay || item.recommendedOutreachPlay,
          matchedNeedSignals:
            scoutItem.matchedNeedSignals && scoutItem.matchedNeedSignals.length > 0
              ? scoutItem.matchedNeedSignals
              : item.matchedNeedSignals,
          missingEvidence:
            scoutItem.missingEvidence && scoutItem.missingEvidence.length > 0
              ? scoutItem.missingEvidence
              : item.missingEvidence,
        };
      });

      const resolvedTopPick =
        parsed.topPickDomain &&
          mergedAccounts.some(
            (a) => a.domain.toLowerCase() === parsed.topPickDomain!.toLowerCase().trim()
          )
          ? parsed.topPickDomain.toLowerCase().trim()
          : baseline.topPickDomain;

      return {
        ...baseline,
        accounts: mergedAccounts,
        topPickDomain: resolvedTopPick,
        comparisonNarrative: parsed.comparisonNarrative,
        synthesizedBy: 'guilds-scout',
      };
    } catch (err: any) {
      if (options.requireLlm) {
        throw err;
      }
      return {
        ...baseline,
        synthesizedBy: 'deterministic',
        synthesisNotice:
          err?.message || 'Deterministic ranking shown (Guilds Scout output validation skipped).',
      };
    }
  }

  public async comparePipelineAccounts(params: {
    workspaceId?: string;
    accountIds?: string[];
    campaignId?: string;
    scope?: 'latest_run' | 'all';
    maxAccounts?: number;
    requireLlm?: boolean;
  }): Promise<AccountComparisonResult> {
    const ws = parseWorkspaceId(params.workspaceId);
    const limit = Math.min(8, Math.max(1, params.maxAccounts || 8));

    let campaignFilter = params.campaignId;
    if (!campaignFilter && params.scope === 'latest_run') {
      const campaigns = await searchCampaignRepository.listCampaigns(ws);
      if (campaigns[0]?.id) {
        campaignFilter = campaigns[0].id;
      }
    }

    let records = await targetAccountRepository.listTargetAccounts(ws, {
      campaignId: campaignFilter,
      sort: 'recent',
    });

    if (params.accountIds && params.accountIds.length > 0) {
      const selected = new Set(params.accountIds);
      const filtered = records.filter((r) => selected.has(r.id));
      if (filtered.length > 0) {
        records = filtered;
      } else {
        const allRecords = await targetAccountRepository.listTargetAccounts(ws, { sort: 'recent' });
        records = allRecords.filter((r) => selected.has(r.id));
      }
    } else if (records.length === 0 && params.scope === 'latest_run') {
      records = await targetAccountRepository.listTargetAccounts(ws, { sort: 'recent' });
    }

    const dossiers = records.slice(0, limit).map(toDossierFromAccount);
    return this.compareDossiersWithBuyerContext(dossiers, undefined, ws, {
      requireLlm: params.requireLlm,
    });
  }
}

export const buyerComparisonService = new BuyerComparisonService();

