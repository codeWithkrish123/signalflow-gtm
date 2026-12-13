import { z } from 'zod';
import { searchCampaignRepository, SearchCampaignRecord } from '../db/repositories/searchCampaignRepository.js';
import { icpRepository } from '../db/repositories/icpRepository.js';
import { portfolioRepository } from '../db/repositories/portfolioRepository.js';
import { credentialVault } from './credentialVault.js';
import { guildsAdapter } from './guildsAdapter.js';
import { ByokConfigurationRequiredError } from './byokReadinessService.js';
import { extractJsonObject } from '../utils/jsonExtract.js';
import { OptionalLlmStringSchema, coerceStringArray, coerceStringValue, llmStringArraySchema } from '../utils/llmSchema.js';

export interface ParsedSearchPlan {
  productOffered: string;
  targetIndustries: string[];
  geography: string[];
  employeeRange: string[];
  minEmployees: number;
  maxEmployees: number;
  relevantTechnologies: string[];
  buyingTriggers: string[];
  decisionMakers: string[];
  searchObjective: string;
  estimatedCredits: number;
  targetCount: number;
  suggestedDiscoveryQueries: string[];
  planningSource?: 'guilds-scout' | 'deterministic';
  plannerWarning?: string;
  icpAnchored?: boolean;
  icpName?: string;
  icpVersion?: number;
  scoutRun?: {
    agentName: 'gtm-scout';
    agentId?: string;
    runId?: string;
    status: 'completed' | 'deterministic' | 'failed';
    modelUsed?: string;
    response?: string;
  };
}

const GEO_CANONICAL_MAP: Record<string, string> = {
  us: 'United States',
  usa: 'United States',
  'u.s.': 'United States',
  'u.s.a.': 'United States',
  uk: 'United Kingdom',
  'u.k.': 'United Kingdom',
  gb: 'United Kingdom',
};

function normalizeGeographyArray(val: unknown): string[] {
  return coerceStringArray(val).map((item) => GEO_CANONICAL_MAP[item.toLowerCase()] || item);
}

const ScoutSearchPlanSchema = z.object({
  productOffered: OptionalLlmStringSchema,
  targetIndustries: llmStringArraySchema(1),
  geography: z.preprocess(normalizeGeographyArray, z.array(z.string().min(1)).min(1)),
  minEmployees: z.coerce.number().int().min(1).default(50),
  maxEmployees: z.coerce.number().int().min(1).default(500),
  relevantTechnologies: llmStringArraySchema(0),
  buyingTriggers: llmStringArraySchema(0),
  decisionMakers: llmStringArraySchema(1),
  searchObjective: z.preprocess((v) => coerceStringValue(v), z.string().min(3)),
  suggestedDiscoveryQueries: z
    .preprocess((v) => coerceStringArray(v).slice(0, 5), z.array(z.string().min(3)).min(1).max(5)),
});

function sanitizeDiscoveryQueries(queries: string[], fallbackQueries: string[]): string[] {
  const cleaned = queries
    .map((q) => q.replace(/site:linkedin\.com[^\s]*/gi, '').replace(/\s+/g, ' ').trim())
    .filter((q) => q.length >= 6);
  const merged = cleaned.length >= 2 ? cleaned : [...cleaned, ...fallbackQueries];
  const unique: string[] = [];
  for (const q of merged) {
    if (!unique.some((existing) => existing.toLowerCase() === q.toLowerCase())) {
      unique.push(q);
    }
    if (unique.length >= 3) break;
  }
  return unique;
}

export class QueryPlanner {
  public async parsePrompt(
    rawPrompt: string,
    workspaceId: string = 'default',
    options: { requireLlm?: boolean } = {}
  ): Promise<ParsedSearchPlan> {
    await credentialVault.hydrateWorkspace(workspaceId);
    const [activeIcp, userCompany] = await Promise.all([
      icpRepository.getActiveIcp(workspaceId),
      portfolioRepository.getUserCompany(workspaceId),
    ]);

    const deterministicPlan = this.buildDeterministicPlan(rawPrompt, activeIcp, userCompany);

    if (!guildsAdapter.canExecuteLlm(workspaceId)) {
      if (options.requireLlm) {
        throw new ByokConfigurationRequiredError(
          ['llm'],
          ['No active AI Model key or Guilds runtime is configured. Configure keys in BYOK Settings first.']
        );
      }
      return {
        ...deterministicPlan,
        planningSource: 'deterministic',
        plannerWarning: 'Using ICP-backed deterministic query planner (no active LLM key or Guilds runtime connected).',
      };
    }

    const requestId = `plan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const scoutPrompt = `You are gtm-scout (ICP & Query Strategist) for SignalFlow GTM.
Translate the user's natural-language customer search prompt below into a structured B2B prospect discovery plan.
Return ONLY a single valid JSON object (no markdown fences) matching:
{
  "productOffered": string,
  "targetIndustries": string[],
  "geography": string[],
  "minEmployees": number,
  "maxEmployees": number,
  "relevantTechnologies": string[],
  "buyingTriggers": string[],
  "decisionMakers": string[],
  "searchObjective": string,
  "suggestedDiscoveryQueries": string[]
}

Rules (PROMPT-FIRST PRECEDENCE):
- User Prompt is the PRIMARY source of truth for WHO to find (target geography, company size, target business type / industry, buyer roles, pain/support needs, and technologies).
- Whenever User Prompt specifies a geography (e.g. "Bangalore", "Gurugram", "India", "UK"), employee range (e.g. "5-15 employees"), target business type (e.g. "B2B customer support startups"), or buyer roles, DO NOT mix or carry over conflicting locations (such as "United States"), industries, roles, or buying triggers from Approved Active ICP.
- Only use Seller Company and Approved Active ICP to understand what "productOffered" is being sold and as fallback defaults for dimensions the User Prompt completely omitted.
- Only populate "relevantTechnologies" if the User Prompt asks for specific technologies/platforms (or return [] when no tech constraint is requested).
- Generate 3 specific web search queries in "suggestedDiscoveryQueries" tailored strictly to the User Prompt's target geography and company profile, designed to discover OFFICIAL organization/company homepages (NEVER use site:linkedin.com, jobs.*, careers.*, indeed, glassdoor, "job description", g2.com, forbes.com, or listicle blog phrasing; focus on company/organization homepage keywords like "official website" "about" OR "services").
- Seller Company: ${JSON.stringify({ name: userCompany?.name, domain: userCompany?.domain, description: userCompany?.description, products: (userCompany?.products_summary || []).slice(0, 3) })}
- Approved Active ICP (fallback context only; never override User Prompt): ${JSON.stringify(activeIcp || { note: 'No approved ICP yet; derive directly from User Prompt and Seller Company' })}
- User Prompt: ${rawPrompt}`;

    const scoutTimeoutMs = Math.min(
      45000,
      Math.max(15000, Number.parseInt(process.env.GUILDS_QUERY_PLANNER_TIMEOUT_MS || '30000', 10))
    );

    try {
      const exec = await guildsAdapter.executeAgentTask({
        agentRole: 'gtm-scout',
        requestId,
        workspaceId,
        prompt: scoutPrompt,
        timeoutMs: scoutTimeoutMs,
        taskType: 'PLANNER',
      });

      if (exec.status === 'PASSED' && exec.text) {
        const parsed = ScoutSearchPlanSchema.parse(extractJsonObject(exec.text));
        const minEmp = Math.max(1, Math.min(parsed.minEmployees, parsed.maxEmployees));
        const maxEmp = Math.max(minEmp, parsed.maxEmployees);

        return {
          productOffered: parsed.productOffered || deterministicPlan.productOffered,
          targetIndustries: parsed.targetIndustries,
          geography: parsed.geography,
          employeeRange: [`${minEmp}-${maxEmp} employees`],
          minEmployees: minEmp,
          maxEmployees: maxEmp,
          relevantTechnologies: parsed.relevantTechnologies,
          buyingTriggers: parsed.buyingTriggers,
          decisionMakers: parsed.decisionMakers,
          searchObjective: parsed.searchObjective,
          estimatedCredits: deterministicPlan.estimatedCredits,
          targetCount: deterministicPlan.targetCount,
          suggestedDiscoveryQueries: sanitizeDiscoveryQueries(
            parsed.suggestedDiscoveryQueries,
            deterministicPlan.suggestedDiscoveryQueries
          ),
          planningSource: 'guilds-scout',
          icpAnchored: Boolean(activeIcp),
          icpName: activeIcp?.name,
          icpVersion: activeIcp?.version,
          scoutRun: {
            agentName: 'gtm-scout',
            agentId: exec.agentId,
            runId: exec.guildsRunId,
            status: 'completed',
            modelUsed: exec.modelUsed,
            response: exec.text.slice(0, 4000),
          },
        };
      }

      if (options.requireLlm) {
        const msg = exec.error || `Guilds Scout unavailable (${exec.status})`;
        if (exec.status === 'BLOCKED' && /no llm provider|not configured|unreachable|not provisioned/i.test(msg)) {
          throw new ByokConfigurationRequiredError(['llm'], [msg]);
        }
        throw new Error(msg);
      }

      return {
        ...deterministicPlan,
        planningSource: 'deterministic',
        plannerWarning: exec.error || `Guilds Scout unavailable (${exec.status}); structured deterministically with ICP rules.`,
      };
    } catch (err: any) {
      if (options.requireLlm) {
        throw err;
      }
      return {
        ...deterministicPlan,
        planningSource: 'deterministic',
        plannerWarning: err?.message || 'Guilds Scout response invalid; structured deterministically with ICP rules.',
      };
    }
  }

  private buildDeterministicPlan(
    rawPrompt: string,
    activeIcp: Awaited<ReturnType<typeof icpRepository.getActiveIcp>>,
    userCompany: Awaited<ReturnType<typeof portfolioRepository.getUserCompany>>
  ): ParsedSearchPlan {
    const text = rawPrompt.toLowerCase();

    // 1. Geography extraction (prompt-first; covers global & Indian hubs before ICP fallback)
    const geography: string[] = [];
    const geoRules: Array<[RegExp, string]> = [
      [/\b(bangalore|bengaluru)\b/i, 'Bangalore, India'],
      [/\b(gurugram|gurgaon)\b/i, 'Gurugram, India'],
      [/\bmumbai\b/i, 'Mumbai, India'],
      [/\b(delhi|new delhi|ncr|noida)\b/i, 'Delhi NCR, India'],
      [/\bhyderabad\b/i, 'Hyderabad, India'],
      [/\bpune\b/i, 'Pune, India'],
      [/\bchennai\b/i, 'Chennai, India'],
      [/\bindia\b/i, 'India'],
      [/\b(us|u\.s\.|united states|america|usa)\b/i, 'United States'],
      [/\b(uk|u\.k\.|united kingdom|britain|england|london)\b/i, 'United Kingdom'],
      [/\bnorth america\b/i, 'North America'],
      [/\b(europe|eu|germany|france|berlin|paris|netherlands|amsterdam)\b/i, 'Europe'],
      [/\bcanada\b/i, 'Canada'],
      [/\bsingapore\b/i, 'Singapore'],
      [/\baustralia\b/i, 'Australia'],
      [/\b(uae|dubai|middle east)\b/i, 'UAE / Middle East'],
      [/\bapac\b/i, 'APAC'],
    ];
    for (const [pattern, label] of geoRules) {
      if (pattern.test(text) && !geography.includes(label)) {
        if (label === 'India' && geography.some((g) => g.endsWith(', India'))) continue;
        geography.push(label);
      }
    }
    if (geography.length === 0 && activeIcp?.geography && activeIcp.geography.length > 0) {
      geography.push(...activeIcp.geography);
    }
    if (geography.length === 0) geography.push('United States', 'United Kingdom');

    // 2. Employee range extraction
    let minEmployees = 50;
    let maxEmployees = 500;
    const employeeRange: string[] = [];

    const sizeMatch = text.match(/(\d+)\s*(?:-|to|–)\s*(\d+)\s*(?:emp|employees|people|staff|team)?/i);
    if (sizeMatch) {
      minEmployees = Math.max(1, parseInt(sizeMatch[1], 10));
      maxEmployees = Math.max(minEmployees, parseInt(sizeMatch[2], 10));
      employeeRange.push(`${minEmployees}-${maxEmployees} employees`);
    } else if (/micro|seed|early[- ]stage|small\s+startup/i.test(text)) {
      minEmployees = 5;
      maxEmployees = 25;
      employeeRange.push('5-25 employees');
    } else if (/startup|early/i.test(text)) {
      minEmployees = 10;
      maxEmployees = 50;
      employeeRange.push('10-50 employees');
    } else if (/enterprise/i.test(text)) {
      minEmployees = 500;
      maxEmployees = 5000;
      employeeRange.push('500+ employees');
    } else if (activeIcp?.target_employee_ranges?.length) {
      employeeRange.push(...activeIcp.target_employee_ranges.slice(0, 2));
    } else {
      employeeRange.push('50-500 employees');
    }

    // 3. Industry extraction
    const targetIndustries: string[] = [];
    if (/customer support|customer service|helpdesk|support automation|cx\b/i.test(text)) {
      targetIndustries.push('B2B Customer Support & CX');
    }
    if (/saas|software/i.test(text)) targetIndustries.push('B2B SaaS');
    if (/fintech|finance|banking|payments/i.test(text)) targetIndustries.push('FinTech');
    if (/e-?commerce|retail|d2c/i.test(text)) targetIndustries.push('E-Commerce');
    if (/health|biotech|medical/i.test(text)) targetIndustries.push('HealthTech');
    if (/data|analytics|\bai\b|artificial intelligence/i.test(text)) targetIndustries.push('Data Infrastructure & AI');
    if (/developer|api|infra|devtools/i.test(text)) targetIndustries.push('Developer Tools');
    if (/edtech|education/i.test(text)) targetIndustries.push('EdTech');
    if (/logistics|supply chain|freight/i.test(text)) targetIndustries.push('Logistics & Supply Chain');
    if (/cyber|security/i.test(text)) targetIndustries.push('Cybersecurity');
    if (/agency|agencies|consulting/i.test(text)) targetIndustries.push('B2B Agencies & Consulting');
    if (/startup/i.test(text) && targetIndustries.length === 0) targetIndustries.push('B2B Startups');
    if (targetIndustries.length === 0 && activeIcp?.target_industries?.length) {
      targetIndustries.push(...activeIcp.target_industries);
    }
    if (targetIndustries.length === 0) {
      targetIndustries.push('B2B SaaS', 'Technology');
    }

    // 4. Relevant Technology extraction
    const relevantTechnologies: string[] = [];
    const techCatalog = [
      'AWS',
      'GCP',
      'Azure',
      'Docker',
      'Kubernetes',
      'PostgreSQL',
      'Next.js',
      'React',
      'Node.js',
      'Python',
      'TypeScript',
      'Snowflake',
      'BigQuery',
      'Databricks',
      'Stripe',
      'Shopify',
      'Zendesk',
      'Intercom',
      'Freshdesk',
      'Salesforce',
      'HubSpot',
      'ServiceNow',
      'Jira',
      'Redis',
      'Kafka',
      'GraphQL',
    ];

    for (const tech of techCatalog) {
      if (new RegExp(`\\b${tech.replace('.', '\\.')}\\b`, 'i').test(rawPrompt)) {
        relevantTechnologies.push(tech);
      }
    }
    if (relevantTechnologies.length === 0 && targetIndustries.length === 0 && activeIcp?.required_technologies?.length) {
      relevantTechnologies.push(...activeIcp.required_technologies);
    }

    // 5. Buying Triggers extraction
    const buyingTriggers: string[] = [];
    if (/hiring|recruit|job|team|expanding/i.test(text)) {
      buyingTriggers.push('Active hiring matching target buyer pain points');
    }
    if (/support|ticket|cx|customer service|helpdesk/i.test(text)) {
      buyingTriggers.push('Scaling customer support operations and response automation needs');
    }
    if (/scale|grow|expand/i.test(text)) {
      buyingTriggers.push('Rapid customer, operational, or team scaling');
    }
    if (/fund|series [abc]|seed|invest/i.test(text)) {
      buyingTriggers.push('Recent funding or infrastructure modernization');
    }
    if (buyingTriggers.length === 0 && activeIcp?.buying_triggers?.length) {
      buyingTriggers.push(...activeIcp.buying_triggers);
    }
    if (buyingTriggers.length === 0) {
      buyingTriggers.push('Operational growth and B2B workflow automation initiatives');
    }

    // 6. Decision Makers extraction
    const decisionMakers: string[] = [];
    const roleCatalog = [
      'CTO',
      'Chief Technology Officer',
      'COO',
      'Chief Operating Officer',
      'VP of Engineering',
      'VP Engineering',
      'Head of Engineering',
      'Head of Data',
      'Head of Customer Experience',
      'Head of Customer Support',
      'Head of Support',
      'VP of Support',
      'Head of Customer Success',
      'Director of Engineering',
      'Head of Product',
      'Head of Operations',
      'Founder',
      'Co-Founder',
      'CEO',
    ];

    for (const role of roleCatalog) {
      if (new RegExp(`\\b${role}\\b`, 'i').test(rawPrompt)) {
        decisionMakers.push(role);
      }
    }
    if (decisionMakers.length === 0 && activeIcp?.target_roles?.length) {
      decisionMakers.push(...activeIcp.target_roles);
    }
    if (decisionMakers.length === 0) {
      decisionMakers.push('CTO', 'VP of Engineering', 'Head of Product');
    }

    const productOffered =
      userCompany?.description ||
      activeIcp?.service_offering ||
      'B2B software solutions and cloud workflow automation';

    const primaryTech = relevantTechnologies[0] || '';
    const primaryIndustry = targetIndustries[0] || 'B2B SaaS';
    const secondaryIndustry = targetIndustries[1] || primaryIndustry;
    const primaryGeo = geography[0] || 'United States';
    const secondaryGeo = geography[1] || primaryGeo;

    const suggestedDiscoveryQueries = [
      `${primaryIndustry} companies ${primaryGeo} ${primaryTech} official website -jobs -careers`.replace(/\s+/g, ' ').trim(),
      `${primaryIndustry} ${primaryGeo} about us contact -jobs -salary -"job description"`.replace(/\s+/g, ' ').trim(),
      `${secondaryIndustry} startups ${secondaryGeo} services platform official site -jobs`.replace(/\s+/g, ' ').trim(),
    ];

    const countMatch = text.match(/find\s+(\d+)\s+(?:companies|startups|businesses|organizations|targets|accounts)/i);
    const parsedTargetCount = countMatch ? Math.min(8, Math.max(2, parseInt(countMatch[1], 10))) : 4;
    const targetCount = parsedTargetCount;
    const estimatedCredits = targetCount * 3;

    return {
      productOffered,
      targetIndustries,
      geography,
      employeeRange,
      minEmployees,
      maxEmployees,
      relevantTechnologies,
      buyingTriggers,
      decisionMakers,
      searchObjective: `Discover and evaluate target companies with verifiable operational need for ${userCompany?.name || 'our product'}`,
      estimatedCredits,
      targetCount,
      suggestedDiscoveryQueries,
      icpAnchored: Boolean(activeIcp),
      icpName: activeIcp?.name,
      icpVersion: activeIcp?.version,
    };
  }

  public async approveAndLaunchCampaign(
    rawPrompt: string,
    parsedPlan: ParsedSearchPlan,
    workspaceId: string = 'default',
    icpProfileId?: string
  ): Promise<SearchCampaignRecord> {
    const campaignId = `camp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const industriesLabel = (parsedPlan.targetIndustries || ['B2B SaaS']).slice(0, 2).join(', ');
    const geoLabel = (parsedPlan.geography || ['Global']).slice(0, 2).join('/');
    const rawName = `Search Campaign: ${industriesLabel} (${geoLabel})`;
    const conciseName = rawName.length > 220 ? `${rawName.slice(0, 217)}...` : rawName;

    const campaignRecord: SearchCampaignRecord = {
      id: campaignId,
      workspace_id: workspaceId,
      icp_profile_id: icpProfileId,
      name: conciseName,
      raw_prompt: rawPrompt,
      parsed_criteria: parsedPlan,
      status: 'APPROVED',
      target_count: parsedPlan.targetCount,
      discovered_count: 0,
      credit_budget: parsedPlan.estimatedCredits,
      credits_used: 0,
      current_target: 'Queued for live Serper/Tavily domain discovery...',
      guilds_activity: {
        plannerRun: parsedPlan.scoutRun || {
          agentName: 'gtm-scout',
          status: 'deterministic',
        },
        targets: [],
        updatedAt: new Date().toISOString(),
      },
    };

    return await searchCampaignRepository.createCampaign(campaignRecord);
  }
}

export const queryPlanner = new QueryPlanner();
