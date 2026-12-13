import { targetAccountRepository, TargetAccountRecord } from '../db/repositories/targetAccountRepository.js';
import { portfolioRepository } from '../db/repositories/portfolioRepository.js';
import {
  CampaignGuildsActivity,
  CampaignTargetAgentActivity,
  searchCampaignRepository,
} from '../db/repositories/searchCampaignRepository.js';
import { credentialVault } from './credentialVault.js';
import { targetResearchService, TargetResearchParams } from './targetResearchService.js';

export interface CandidateDiscoveryParams {
  campaignId?: string;
  workspaceId?: string;
  customPrompt?: string;
  maxCandidates?: number;
}

const EXCLUDED_DISCOVERY_HOSTS =
  /google|linkedin|github|wikipedia|youtube|medium|yahoo|hubspot|builtin|forbes|techcrunch|g2|capterra|trustradius|reddit|quora|news|blog|investor|gartner|statista|crunchbase|x\.com|twitter\.com|facebook\.com|indeed|glassdoor|ziprecruiter|monster|workday|greenhouse|lever\.co|ashbyhq|workable|simplyhired|idealist|charityjob|councilofnonprofits|nonprofitmaine|marylandnonprofits|philanthropy\.com|candid\.org|guidestar/i;

const EXCLUDED_SUBDOMAIN_PREFIX =
  /^(?:jobs?|careers?|apply|talent|hiring|boards?|search|docs|help|support)\./i;

const EXCLUDED_URL_PATH_PATTERN =
  /\/(?:jobs?|careers?|job-description|openings|vacancies|apply|search|tag|category)\b/i;

const EXCLUDED_TITLE_PATTERN =
  /you searched for|job description|\bjobs in\b|\bcareers at\b|hiring near|\btop \d+\b|\bbest \d+\b|\bsalary\b|\bsign in\b|\blog in\b/i;

/** Filters out job boards, career subdomains, search pages, and directory hosts from target discovery. */
export function isEligibleDiscoveryCandidate(opts: {
  domain: string;
  excludeDomain?: string;
  rawPath?: string;
  rawTitle?: string;
}): boolean {
  const clean = opts.domain
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');
  if (!clean || !clean.includes('.')) return false;
  if (opts.excludeDomain && clean === opts.excludeDomain.replace(/^www\./, '').toLowerCase()) return false;
  if (EXCLUDED_DISCOVERY_HOSTS.test(clean)) return false;
  if (EXCLUDED_SUBDOMAIN_PREFIX.test(clean)) return false;
  if (opts.rawPath && EXCLUDED_URL_PATH_PATTERN.test(opts.rawPath)) return false;
  if (opts.rawTitle && EXCLUDED_TITLE_PATTERN.test(opts.rawTitle)) return false;
  return true;
}

export class TargetDiscoveryEngine {
  public async runDiscovery(params: CandidateDiscoveryParams): Promise<TargetAccountRecord[]> {
    const workspaceId = params.workspaceId || 'default';
    const limit = Math.min(10, Math.max(1, params.maxCandidates || 4));
    const campaign = params.campaignId ? await searchCampaignRepository.getCampaign(params.campaignId) : null;
    const userCompany = await portfolioRepository.getUserCompany(workspaceId);
    const userDomain = userCompany?.domain?.toLowerCase().trim();

    const basePlannerRun =
      campaign?.guilds_activity?.plannerRun ||
      campaign?.parsed_criteria?.scoutRun || {
        agentName: 'gtm-scout' as const,
        status: 'completed' as const,
      };
    let targetActivities: CampaignTargetAgentActivity[] = [];
    let progressChain = Promise.resolve();

    const persistCampaignActivity = (extraUpdates: Record<string, any> = {}) => {
      if (!campaign) return;
      const snapshot: CampaignGuildsActivity = {
        plannerRun: basePlannerRun,
        targets: targetActivities.map((t) => ({
          ...t,
          guildsRun: t.guildsRun
            ? {
                ...t.guildsRun,
                agents: t.guildsRun.agents.map((a) => ({
                  ...a,
                  response: a.response ? a.response.slice(0, 4000) : undefined,
                })),
              }
            : undefined,
        })),
        updatedAt: new Date().toISOString(),
      };
      progressChain = progressChain
        .then(() =>
          searchCampaignRepository.updateCampaignProgress(campaign.id, {
            ...extraUpdates,
            guilds_activity: snapshot,
          })
        )
        .catch((err) => {
          console.warn('[TargetDiscoveryEngine] Campaign progress update failed:', err?.message || err);
        });
    };

    if (campaign) {
      persistCampaignActivity({
        status: 'RUNNING',
        discovered_count: 0,
        credits_used: 0,
        current_target: 'Searching Serper & Tavily for matching target organizations...',
        error_message: undefined,
      });
      await progressChain;
    }

    console.log(`[TargetDiscoveryEngine] Starting Guilds-backed discovery pipeline for campaign: ${campaign?.name || 'Ad-hoc'}`);

    const candidateDomains = await this.discoverCandidateDomains(
      campaign?.parsed_criteria,
      limit,
      workspaceId,
      userDomain
    );

    if (candidateDomains.length === 0) {
      if (campaign) {
        persistCampaignActivity({
          status: 'FAILED',
          discovered_count: 0,
          credits_used: 0,
          current_target: null,
          error_message: 'No candidate organization domains returned from configured search providers (Serper/Tavily).',
        });
        await progressChain;
      }
      return [];
    }

    targetActivities = candidateDomains.map((c) => ({
      domain: c.domain,
      name: c.name,
      status: 'pending',
    }));
    if (campaign) {
      persistCampaignActivity({
        status: 'RUNNING',
        current_target: `Discovered ${candidateDomains.length} target domain(s); starting 4-agent Guilds research...`,
      });
      await progressChain;
    }

    const auditedAccounts: TargetAccountRecord[] = [];
    let lastResearchError: string | undefined;
    for (let idx = 0; idx < candidateDomains.length; idx += 1) {
      const item = candidateDomains[idx]!;
      targetActivities[idx] = {
        ...targetActivities[idx]!,
        status: 'running',
      };
      try {
        if (campaign) {
          persistCampaignActivity({
            status: 'RUNNING',
            current_target: `Researching ${item.name} (${item.domain}) via 4 Guilds agents (${idx + 1}/${candidateDomains.length})...`,
          });
        }
        console.log(`[TargetDiscoveryEngine] Running 4-agent Guilds research for target: ${item.name} (${item.domain})`);
        const researchResult = await targetResearchService.researchAndPersistTarget({
          domain: item.domain,
          name: item.name,
          industry: item.industry,
          workspaceId,
          campaignId: params.campaignId,
          forceRefresh: true,
          onProgress: (update) => {
            targetActivities[idx] = {
              ...targetActivities[idx]!,
              status: update.step === 'FAILED' ? 'failed' : 'running',
              guildsRun: update.guildsRun,
            };
            if (campaign) {
              persistCampaignActivity({
                status: 'RUNNING',
                current_target: `[${idx + 1}/${candidateDomains.length}] ${item.domain}: ${update.message}`,
              });
            }
          },
        });
        const account = researchResult.targetAccount;

        targetActivities[idx] = {
          domain: item.domain,
          name: account.name || item.name,
          status: 'completed',
          guildsRun: researchResult.guildsRun,
        };
        auditedAccounts.push(account);
        if (campaign) {
          persistCampaignActivity({
            status: 'RUNNING',
            discovered_count: auditedAccounts.length,
            credits_used: auditedAccounts.length * 3,
            current_target: `Saved ${account.name} (${account.domain}). Preparing next target...`,
          });
        }
      } catch (err: any) {
        lastResearchError = err?.message || String(err);
        targetActivities[idx] = {
          ...targetActivities[idx]!,
          status: 'failed',
          error: lastResearchError,
        };
        if (campaign) {
          persistCampaignActivity({
            status: 'RUNNING',
            current_target: `Target ${item.domain} failed: ${lastResearchError}`,
          });
        }
        console.warn(`[TargetDiscoveryEngine] Error researching ${item.domain}:`, lastResearchError);
      }
    }

    if (campaign) {
      persistCampaignActivity({
        status: auditedAccounts.length > 0 ? 'COMPLETED' : 'FAILED',
        discovered_count: auditedAccounts.length,
        credits_used: auditedAccounts.length * 3,
        current_target: null,
        error_message:
          auditedAccounts.length === 0
            ? lastResearchError || 'Candidate domains were discovered, but research failed for all accounts.'
            : undefined,
      });
      await progressChain;
    }

    return auditedAccounts;
  }

  private async discoverCandidateDomains(
    criteria?: Record<string, any>,
    limit: number = 4,
    workspaceId: string = 'default',
    excludeDomain?: string
  ): Promise<Array<{ domain: string; name: string; industry: string }>> {
    await credentialVault.hydrateWorkspace(workspaceId);
    const creds = credentialVault.getCredentials(workspaceId);
    const serperKey = creds.serperApiKey;
    const tavilyKey = creds.tavilyApiKey;
    const discovered: Array<{ domain: string; name: string; industry: string }> = [];

    const addCandidate = (domain: string, name: string, industry: string, rawPath?: string, rawTitle?: string) => {
      const clean = domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
      if (!isEligibleDiscoveryCandidate({ domain: clean, excludeDomain, rawPath, rawTitle })) return;
      if (discovered.some((item) => item.domain === clean)) return;
      discovered.push({
        domain: clean,
        name: name || clean.split('.')[0]!,
        industry: industry || criteria?.targetIndustries?.[0] || 'B2B SaaS',
      });
    };

    const tryAddSearchResult = (rawUrl: string, rawTitle: string = '') => {
      try {
        const parsedUrl = new URL(rawUrl);
        const host = parsedUrl.hostname;
        const cleanTitle = String(rawTitle || '');
        const titleName = cleanTitle.split(/\s+[-–|:]\s+/)[0]?.trim() || host;
        addCandidate(host, titleName, criteria?.targetIndustries?.[0], parsedUrl.pathname, cleanTitle);
      } catch {
        // ignore invalid URL
      }
    };

    if (criteria?.targetDomains && Array.isArray(criteria.targetDomains)) {
      for (const d of criteria.targetDomains) {
        if (typeof d === 'string') {
          const base = d.split('.')[0] || d;
          addCandidate(d, base.charAt(0).toUpperCase() + base.slice(1), criteria.targetIndustries?.[0]);
        }
      }
    }

    const baseQueries: string[] = Array.isArray(criteria?.suggestedDiscoveryQueries) && criteria.suggestedDiscoveryQueries.length > 0
      ? criteria.suggestedDiscoveryQueries.slice(0, 3)
      : [
          criteria?.targetIndustries && criteria.targetIndustries.length > 0
            ? `top ${criteria.targetIndustries[0]} organizations official website`
            : 'fast growing B2B SaaS companies official site',
        ];
    const cleanInd = String(criteria?.targetIndustries?.[0] || 'B2B SaaS').slice(0, 80);
    const cleanGeo = String(criteria?.geography?.[0] || 'United States').slice(0, 40);
    const queries: string[] = [
      ...baseQueries,
      `"${cleanInd}" "${cleanGeo}" "about" OR "contact" official website -jobs -careers -"job description"`,
    ];

    // 1. Check Serper Google Organic Live Search across structured queries
    if (serperKey && serperKey.length > 10 && discovered.length < limit) {
      for (const query of queries) {
        if (discovered.length >= limit) break;
        try {
          const res = await fetch('https://google.serper.dev/search', {
            method: 'POST',
            headers: {
              'X-API-KEY': serperKey,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ q: query, num: limit + 6 }),
          });

          if (res.ok) {
            const data = (await res.json()) as any;
            for (const item of data.organic || []) {
              tryAddSearchResult(item.link, item.title);
              if (discovered.length >= limit) break;
            }
          }
        } catch (err: any) {
          console.warn('[Discovery] Serper live search failed:', err.message);
        }
      }
    }

    // 2. Fallback to Tavily Live Search across queries if still below target limit
    if (discovered.length < limit && tavilyKey && tavilyKey.length > 5) {
      for (const query of queries) {
        if (discovered.length >= limit) break;
        try {
          const tavilyRes = await fetch('https://api.tavily.com/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              api_key: tavilyKey,
              query: `${query} official site`,
              search_depth: 'basic',
              max_results: limit + 4,
            }),
          });

          if (tavilyRes.ok) {
            const tavilyData = (await tavilyRes.json()) as any;
            for (const item of tavilyData.results || []) {
              tryAddSearchResult(item.url, item.title);
              if (discovered.length >= limit) break;
            }
          }
        } catch (err: any) {
          console.warn('[Discovery] Tavily live search failed:', err.message);
        }
      }
    }

    // 3. Explicit demo flag only (zero silent fallback)
    if (discovered.length === 0 && criteria?.demo === true) {
      const demoPool = [
        { domain: 'postman.com', name: 'Postman', industry: 'Developer Tools' },
        { domain: 'brex.com', name: 'Brex', industry: 'FinTech' },
        { domain: 'ramp.com', name: 'Ramp', industry: 'FinTech' },
        { domain: 'vanta.com', name: 'Vanta', industry: 'Security & Compliance' },
      ];
      for (const item of demoPool) {
        addCandidate(item.domain, item.name, item.industry);
        if (discovered.length >= limit) break;
      }
    }

    return discovered.slice(0, limit);
  }

  public async auditTargetAccount(params: {
    domain: string;
    name?: string;
    industry?: string;
    workspaceId: string;
    campaignId?: string;
    forceRefresh?: boolean;
    onProgress?: TargetResearchParams['onProgress'];
  }): Promise<TargetAccountRecord> {
    const result = await targetResearchService.researchAndPersistTarget({
      domain: params.domain,
      name: params.name,
      industry: params.industry,
      workspaceId: params.workspaceId,
      campaignId: params.campaignId,
      forceRefresh: params.forceRefresh ?? true,
      onProgress: params.onProgress,
    });
    return result.targetAccount;
  }
}

export const targetDiscoveryEngine = new TargetDiscoveryEngine();
