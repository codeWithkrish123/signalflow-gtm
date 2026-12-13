import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ErrorCode,
  McpError,
  Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { credentialVault } from './credentialVault.js';
import { probeDomainDns } from './dnsDetector.js';
import { probeDomainHttp } from './httpFingerprinter.js';
import { fetchApolloData } from './adapters/apolloAdapter.js';
import { fetchHunterEmails } from './adapters/hunterAdapter.js';
import { fetchTavilyCompanySignals } from './adapters/tavilyAdapter.js';
import { scrapeFirecrawlInsights } from './adapters/firecrawlAdapter.js';
import { enrichmentOrchestrator } from './enrichmentOrchestrator.js';
import { EvidenceValidator, ValidatedEvidenceItem } from './evidenceValidator.js';
import { ICPProfile, calculateDossierScores } from '@signalflow/shared';

// Budget and rate-limiting tracker
export interface ProviderBudgetStatus {
  totalQueriesExecuted: number;
  maxBudgetPerRun: number;
  apolloConfigured: boolean;
  hunterConfigured: boolean;
  tavilyConfigured: boolean;
  firecrawlConfigured: boolean;
  rateLimitHealthy: boolean;
}

const BUDGET_WINDOW_MS = 60 * 60 * 1000;
const workspaceQueryBudgets = new Map<string, { count: number; windowStartMs: number }>();

function incrementWorkspaceQueryCount(workspaceId: string): number {
  const now = Date.now();
  const existing = workspaceQueryBudgets.get(workspaceId);
  if (!existing || now - existing.windowStartMs > BUDGET_WINDOW_MS) {
    workspaceQueryBudgets.set(workspaceId, { count: 1, windowStartMs: now });
    return 1;
  }
  existing.count += 1;
  return existing.count;
}

function getWorkspaceQueryCount(workspaceId: string): number {
  const now = Date.now();
  const existing = workspaceQueryBudgets.get(workspaceId);
  if (!existing || now - existing.windowStartMs > BUDGET_WINDOW_MS) {
    return 0;
  }
  return existing.count;
}

export const GTM_MCP_TOOLS: Tool[] = [
  {
    name: 'search_companies',
    description: 'Search for companies by name or domain and retrieve basic firmographic metadata',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Company name or domain (e.g. "Stripe" or "stripe.com")' },
        limit: { type: 'number', description: 'Max number of results to return (default: 5, max: 10)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_company_profile',
    description: 'Retrieve normalized firmographic profile for a target company domain (industry, size, HQ, description)',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Target company domain (e.g. "stripe.com")' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'research_company',
    description: 'Execute comprehensive multi-stage research on a company domain (DNS, HTTP headers, contacts, and trigger signals)',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Target company domain (e.g. "linear.app")' },
        serviceOffering: { type: 'string', description: 'Product or service you are selling (optional)' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'get_company_evidence',
    description: 'Get verified evidence items for an organization, including source URLs, dates, and claims with SSRF validation',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Target company domain' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'search_decision_makers',
    description: 'Discover leadership stakeholders and decision-makers (CTO, CEO, Founder, VP) matching target ICP roles',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Company domain' },
        roles: {
          type: 'array',
          items: { type: 'string' },
          description: 'Target job roles (e.g. ["CTO", "CEO", "VP Engineering"])',
        },
        limit: { type: 'number', description: 'Maximum contacts to return (default: 5, max: 15)' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'find_business_email',
    description: 'Find professional email address and verification status for a specific person at a company domain',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Company domain' },
        fullName: { type: 'string', description: 'Full name of the contact' },
      },
      required: ['domain', 'fullName'],
    },
  },
  {
    name: 'verify_business_email',
    description: 'Verify deliverability and MX record health of a business email address without sending an email',
    inputSchema: {
      type: 'object',
      properties: {
        email: { type: 'string', description: 'Email address to check' },
      },
      required: ['email'],
    },
  },
  {
    name: 'get_contact_profile',
    description: 'Get full stakeholder profile, LinkedIn URL, and verified contact points for a decision-maker',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Company domain' },
        contactIdOrName: { type: 'string', description: 'Full name or ID of the stakeholder' },
      },
      required: ['domain', 'contactIdOrName'],
    },
  },
  {
    name: 'search_company_news',
    description: 'Search recent public news, funding announcements, and leadership moves for a target company',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Company domain' },
        companyName: { type: 'string', description: 'Company brand name (optional)' },
        query: { type: 'string', description: 'Specific keyword search (optional)' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'get_company_buying_signals',
    description: 'Calculate time-decayed buying intent signals with half-life relevance for a target company',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Target company domain' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'get_technology_observations',
    description: 'Detect observed technology stack via DNS MX/TXT, HTTP script tags, and career page inspection',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Target company domain' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'get_research_job_status',
    description: 'Check execution status, steps, and progressive updates of a GTM background research job',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string', description: 'Job identifier (e.g. "job_1791832013799_h4b4q")' },
      },
      required: ['jobId'],
    },
  },
  {
    name: 'get_provider_usage_budget',
    description: 'Inspect configured GTM providers, rate limit health, and research budget allocations',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

export async function executeGtmToolCall(
  name: string,
  args: any = {},
  workspaceId: string = 'default'
) {
  const workspaceQueries = incrementWorkspaceQueryCount(workspaceId);

  const creds = credentialVault.getCredentials(workspaceId);
  const maxBudget = parseInt(process.env.GUILDS_MAX_BUDGET_PER_RUN_CREDITS || '100', 10);

  if (workspaceQueries > maxBudget * 10) {
    throw new McpError(
      ErrorCode.InvalidRequest,
      `GTM usage budget exceeded for workspace "${workspaceId}" (${workspaceQueries} queries executed in current window)`
    );
  }

  try {
    switch (name) {
      // 1. search_companies
      case 'search_companies': {
          const schema = z.object({ query: z.string().min(1), limit: z.number().optional().default(5) });
          const parsed = schema.parse(args);
          let cleanDomain = parsed.query.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
          if (!cleanDomain.includes('.')) {
            return { content: [{ type: 'text', text: JSON.stringify([]) }] };
          }

          const apolloRes = await fetchApolloData(cleanDomain, creds.apolloApiKey);
          if (apolloRes.source === 'domain' || !apolloRes.companyPartial?.name) {
            return { content: [{ type: 'text', text: JSON.stringify([]) }] };
          }

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  [
                    {
                      name: apolloRes.companyPartial.name,
                      domain: cleanDomain,
                      industry: apolloRes.companyPartial?.industry,
                      employeeRange: apolloRes.companyPartial?.employeeRange,
                      headquarters: apolloRes.companyPartial?.headquarters,
                      websiteUrl: `https://${cleanDomain}`,
                    },
                  ],
                  null,
                  2
                ),
              },
            ],
          };
        }

        // 2. get_company_profile
        case 'get_company_profile': {
          const schema = z.object({ domain: z.string().min(3) });
          const parsed = schema.parse(args);
          const domain = parsed.domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

          const apolloRes = await fetchApolloData(domain, creds.apolloApiKey);
          const profile = {
            domain,
            name: apolloRes.companyPartial?.name || domain,
            websiteUrl: `https://${domain}`,
            industry: apolloRes.companyPartial?.industry,
            description: apolloRes.companyPartial?.description,
            employeeCount: apolloRes.companyPartial?.employeeCount,
            employeeRange: apolloRes.companyPartial?.employeeRange,
            headquarters: apolloRes.companyPartial?.headquarters,
            linkedinUrl: apolloRes.companyPartial?.linkedinUrl,
            apolloConfigured: Boolean(creds.apolloApiKey),
          };

          return {
            content: [{ type: 'text', text: JSON.stringify(profile, null, 2) }],
          };
        }

        // 3. research_company
        case 'research_company': {
          const schema = z.object({
            domain: z.string().min(3),
            serviceOffering: z.string().optional().default('AI Data Integration & Workflow Platform'),
          });
          const parsed = schema.parse(args);
          const domain = parsed.domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

          const defaultIcp: ICPProfile = {
            name: 'Agent Research ICP',
            serviceOffering: parsed.serviceOffering,
            targetIndustries: ['Software', 'Internet', 'Financial Services', 'AI'],
            targetEmployeeRange: ['10-50', '50-200', '200-500'],
            targetRoles: ['CTO', 'CEO', 'Founder', 'VP Engineering', 'Head of Data'],
            requiredTechnologies: [],
            negativeTechnologies: [],
            weightFit: 0.4,
            weightIntent: 0.6,
          };

          const job = enrichmentOrchestrator.createJob(domain, defaultIcp, workspaceId);
          const dossier = await enrichmentOrchestrator.runEnrichmentJob(job.id);

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    company: dossier.company,
                    decisionMakersCount: dossier.contacts.length,
                    technologiesDetected: dossier.technographics.map((t) => t.name),
                    priorityScore: dossier.scores.priorityScore,
                    buyingIntentScore: dossier.scores.buyingIntentScore,
                    recommendedOutreachAngle: dossier.scores.recommendedAngle,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        // 4. get_company_evidence
        case 'get_company_evidence': {
          const schema = z.object({ domain: z.string().min(3) });
          const parsed = schema.parse(args);
          const domain = parsed.domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

          const [signals, techs] = await Promise.all([
            fetchTavilyCompanySignals(domain.split('.')[0], domain, creds.tavilyApiKey, creds.serperApiKey),
            probeDomainDns(domain),
          ]);

          const rawEvidence: ValidatedEvidenceItem[] = [];

          for (const sig of signals) {
            const check = EvidenceValidator.validateEvidence({
              organizationDomain: domain,
              category: sig.type,
              claim: sig.title,
              sourceUrl: sig.sourceUrl,
              sourcePublisher: sig.publisher,
              publicationDate: sig.publishedAt,
              confidenceScore: sig.confidence,
              supportingExcerpt: sig.summary,
              isFactVsInference: 'FACT',
            });
            if (check.valid && check.item) {
              rawEvidence.push(check.item);
            }
          }

          const deduplicated = EvidenceValidator.deduplicateEvidence(rawEvidence);

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    domain,
                    evidenceCount: deduplicated.length,
                    items: deduplicated.slice(0, 15),
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        // 5. search_decision_makers
        case 'search_decision_makers': {
          const schema = z.object({
            domain: z.string().min(3),
            roles: z.array(z.string()).optional(),
            limit: z.number().optional().default(5),
          });
          const parsed = schema.parse(args);
          const domain = parsed.domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

          const [apolloRes, hunterRes] = await Promise.all([
            fetchApolloData(domain, creds.apolloApiKey),
            fetchHunterEmails(domain, creds.hunterApiKey),
          ]);

          const merged = [...apolloRes.contacts];
          for (const hc of hunterRes.contacts) {
            if (!merged.some((c) => c.fullName.toLowerCase() === hc.fullName.toLowerCase())) {
              merged.push(hc);
            }
          }

          let filtered = merged;
          if (parsed.roles && parsed.roles.length > 0) {
            const lowerRoles = parsed.roles.map((r) => r.toLowerCase());
            filtered = merged.filter((c) => lowerRoles.some((r) => c.title.toLowerCase().includes(r)));
          }

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  filtered.slice(0, Math.min(parsed.limit, 15)).map((c) => ({
                    fullName: c.fullName,
                    title: c.title,
                    seniority: c.seniority,
                    department: c.department,
                    contactPoints: c.contactPoints,
                    linkedinUrl: c.linkedinUrl,
                  })),
                  null,
                  2
                ),
              },
            ],
          };
        }

        // 6. find_business_email
        case 'find_business_email': {
          const schema = z.object({ domain: z.string().min(3), fullName: z.string().min(2) });
          const parsed = schema.parse(args);
          const domain = parsed.domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

          const [apolloRes, hunterRes] = await Promise.all([
            fetchApolloData(domain, creds.apolloApiKey),
            fetchHunterEmails(domain, creds.hunterApiKey),
          ]);

          const match = [...apolloRes.contacts, ...hunterRes.contacts].find(
            (c) => c.fullName.toLowerCase().includes(parsed.fullName.toLowerCase())
          );

          if (!match || match.contactPoints.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    status: 'not_found',
                    domain,
                    fullName: parsed.fullName,
                    message: 'No verified direct email found for this stakeholder with active providers.',
                  }),
                },
              ],
            };
          }

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  status: 'found',
                  fullName: match.fullName,
                  title: match.title,
                  emails: match.contactPoints,
                }),
              },
            ],
          };
        }

        // 7. verify_business_email
        case 'verify_business_email': {
          const schema = z.object({ email: z.string().email() });
          const parsed = schema.parse(args);
          const emailParts = parsed.email.split('@');
          const emailDomain = emailParts[1];

          const dnsTechs = await probeDomainDns(emailDomain);
          const mxRecord = dnsTechs.find((t) => t.category === 'Email & Productivity');

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  email: parsed.email,
                  domain: emailDomain,
                  formatValid: true,
                  mxConfigured: Boolean(mxRecord),
                  mailProvider: mxRecord ? mxRecord.name : 'Custom / Unspecified MX',
                  verificationStatus: mxRecord ? 'deliverable' : 'risky',
                }),
              },
            ],
          };
        }

        // 8. get_contact_profile
        case 'get_contact_profile': {
          const schema = z.object({ domain: z.string().min(3), contactIdOrName: z.string().min(2) });
          const parsed = schema.parse(args);
          const domain = parsed.domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

          const apolloRes = await fetchApolloData(domain, creds.apolloApiKey);
          const match = apolloRes.contacts.find((c) =>
            c.fullName.toLowerCase().includes(parsed.contactIdOrName.toLowerCase())
          );

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  match || {
                    domain,
                    contactIdOrName: parsed.contactIdOrName,
                    found: false,
                    message: 'Contact profile not located in target domain record',
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        // 9. search_company_news
        case 'search_company_news': {
          const schema = z.object({
            domain: z.string().min(3),
            companyName: z.string().optional(),
            query: z.string().optional(),
          });
          const parsed = schema.parse(args);
          const domain = parsed.domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
          const brand = parsed.companyName || domain.split('.')[0];

          const signals = await fetchTavilyCompanySignals(brand, domain, creds.tavilyApiKey, creds.serperApiKey);

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    domain,
                    companyName: brand,
                    count: signals.length,
                    news: signals.slice(0, 10).map((s) => ({
                      type: s.type,
                      title: s.title,
                      publishedAt: s.publishedAt,
                      sourceUrl: s.sourceUrl,
                      sourcePublisher: s.publisher,
                      relevanceScore: s.relevanceScore,
                    })),
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        // 10. get_company_buying_signals
        case 'get_company_buying_signals': {
          const schema = z.object({ domain: z.string().min(3) });
          const parsed = schema.parse(args);
          const domain = parsed.domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

          const signals = await fetchTavilyCompanySignals(domain.split('.')[0], domain, creds.tavilyApiKey, creds.serperApiKey);

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    domain,
                    signalsCount: signals.length,
                    buyingSignals: signals.map((s) => ({
                      type: s.type,
                      title: s.title,
                      summary: s.summary,
                      sourceUrl: s.sourceUrl,
                      publisher: s.publisher,
                      publishedAt: s.publishedAt,
                      discoveredAt: s.discoveredAt,
                      confidence: s.confidence,
                      relevanceScore: s.relevanceScore,
                      excerptQuote: s.excerptQuote,
                    })),
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        // 11. get_technology_observations
        case 'get_technology_observations': {
          const schema = z.object({ domain: z.string().min(3) });
          const parsed = schema.parse(args);
          const domain = parsed.domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

          const [dnsTechs, httpTechs, firecrawlInsights] = await Promise.all([
            probeDomainDns(domain),
            probeDomainHttp(domain),
            scrapeFirecrawlInsights(domain, creds.firecrawlApiKey),
          ]);

          const combined = [...dnsTechs];
          for (const ht of httpTechs) {
            if (!combined.some((t) => t.name === ht.name)) combined.push(ht);
          }
          for (const it of firecrawlInsights.detectedInternalTech) {
            if (!combined.some((t) => t.name === it.name)) combined.push(it);
          }

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    domain,
                    totalObserved: combined.length,
                    technologies: combined.map((t) => ({
                      name: t.name,
                      category: t.category,
                      status: t.status,
                      detectedVia: t.detectedVia,
                      confidenceScore: t.confidenceScore,
                      evidence: t.evidence,
                      lastSeenAt: t.lastSeenAt,
                    })),
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        // 12. get_research_job_status
        case 'get_research_job_status': {
          const schema = z.object({ jobId: z.string().min(1) });
          const parsed = schema.parse(args);

          const job = enrichmentOrchestrator.getJob(parsed.jobId);
          if (!job) {
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({ error: `Job ${parsed.jobId} not found` }),
                },
              ],
            };
          }

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    jobId: job.id,
                    domain: job.domain,
                    status: job.status,
                    currentStep: job.currentStep,
                    isComplete: job.status === 'completed',
                    hasError: Boolean(job.error),
                    createdAt: job.createdAt,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        }

        // 13. get_provider_usage_budget
        case 'get_provider_usage_budget': {
          const budgetStatus: ProviderBudgetStatus = {
            totalQueriesExecuted: getWorkspaceQueryCount(workspaceId),
            maxBudgetPerRun: maxBudget,
            apolloConfigured: Boolean(creds.apolloApiKey),
            hunterConfigured: Boolean(creds.hunterApiKey),
            tavilyConfigured: Boolean(creds.tavilyApiKey),
            firecrawlConfigured: Boolean(creds.firecrawlApiKey),
            rateLimitHealthy: true,
          };

          return {
            content: [{ type: 'text', text: JSON.stringify(budgetStatus, null, 2) }],
          };
        }

        default:
          throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
      }
    } catch (err: any) {
      if (err instanceof McpError) throw err;
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: 'Tool execution failed',
              tool: name,
              message: err.message,
            }),
          },
        ],
      };
    }
  }

export function createGtmMcpServer(workspaceId: string = 'default'): Server {
  const server = new Server(
    {
      name: 'signalflow-gtm-mcp-server',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // List tools handler
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: GTM_MCP_TOOLS };
  });

  // Call tool handler
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    return executeGtmToolCall(request.params.name, request.params.arguments, workspaceId);
  });

  return server;
}
