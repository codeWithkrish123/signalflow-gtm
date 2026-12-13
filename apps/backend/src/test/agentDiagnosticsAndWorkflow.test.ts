import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  agentDiagnosticService,
  ScoutIcpOutputSchema,
} from '../services/agentDiagnosticService.js';
import { EvidenceValidator } from '../services/evidenceValidator.js';
import { queryPlanner } from '../services/queryPlanner.js';
import { icpWorkflowService } from '../services/icpWorkflowService.js';
import { icpRepository } from '../db/repositories/icpRepository.js';
import { db } from '../db/connection.js';
import {
  calculateDossierScores,
  ICPProfile,
  Company,
  ContactPerson,
  TechObservation,
  SignalItem,
} from '@signalflow/shared';

after(async () => {
  await db.close();
});

test('1. Agent Health Diagnostics: Role Mapping & Config Metadata Contract', async () => {
  const result = await agentDiagnosticService.runAllDiagnostics('config', 'default');
  assert.equal(result.agents.length, 4, 'Must register exactly four agents');

  const scout = result.agents.find((a) => a.agentId === 'agent_scout');
  const researcher = result.agents.find((a) => a.agentId === 'agent_researcher');
  const contact = result.agents.find((a) => a.agentId === 'agent_contact');
  const reviewer = result.agents.find((a) => a.agentId === 'agent_reviewer');

  assert.equal(scout?.mappedRole, 'Scout / ICP Strategist');
  assert.equal(scout?.roleName, 'gtm-scout');
  assert.equal(researcher?.mappedRole, 'Company Intelligence Researcher');
  assert.equal(researcher?.roleName, 'firmographic-analyst');
  assert.equal(contact?.mappedRole, 'Decision-Maker Finder');
  assert.equal(contact?.roleName, 'buying-signal-tracker');
  assert.equal(reviewer?.mappedRole, 'Evidence Reviewer');
  assert.equal(reviewer?.roleName, 'dossier-architect');
});

test('2. Blocked Honesty: Missing Guilds / Missing Credentials return BLOCKED (never fake PASSED)', async () => {
  const { credentialVault } = await import('../services/credentialVault.js');
  const prevEnabled = process.env.GUILDS_INTEGRATION_ENABLED;
  const prevStrict = process.env.BYOK_STRICT_ISOLATION;
  const prevApollo = process.env.APOLLO_API_KEY;
  const prevHunter = process.env.HUNTER_API_KEY;
  const ws = 'ws_blocked_honesty_test';

  process.env.GUILDS_INTEGRATION_ENABLED = 'false';
  process.env.BYOK_STRICT_ISOLATION = 'true';
  delete process.env.APOLLO_API_KEY;
  delete process.env.HUNTER_API_KEY;
  credentialVault.clearCacheForTests(ws);

  try {
    const scoutReport = await agentDiagnosticService.testScoutAgent('live', ws);
    assert.equal(scoutReport.currentTestResult, 'BLOCKED', 'Scout must be BLOCKED when Guilds is disabled');
    assert.equal(scoutReport.outputSample, null, 'Blocked Scout must not return mock outputSample');

    const contactReport = await agentDiagnosticService.testDecisionMakerAgent('live', ws);
    assert.equal(contactReport.currentTestResult, 'BLOCKED', 'Contact finder must be BLOCKED without Apollo/Hunter keys');

    const reviewerReport = await agentDiagnosticService.testEvidenceReviewerAgent('live', ws);
    assert.equal(reviewerReport.currentTestResult, 'BLOCKED', 'Reviewer must be BLOCKED when Guilds runtime is disabled');
    assert.ok(reviewerReport.outputSample, 'Deterministic SSRF/injection checks should still report findings');
    assert.equal(reviewerReport.outputSample.acceptedCount, 2);
    assert.equal(reviewerReport.outputSample.rejectedCount, 3);
    assert.equal(reviewerReport.outputSample.deduplicatedCount, 1);
  } finally {
    credentialVault.clearCacheForTests(ws);
    if (prevEnabled !== undefined) process.env.GUILDS_INTEGRATION_ENABLED = prevEnabled;
    else delete process.env.GUILDS_INTEGRATION_ENABLED;
    if (prevStrict !== undefined) process.env.BYOK_STRICT_ISOLATION = prevStrict;
    else delete process.env.BYOK_STRICT_ISOLATION;
    if (prevApollo !== undefined) process.env.APOLLO_API_KEY = prevApollo;
    if (prevHunter !== undefined) process.env.HUNTER_API_KEY = prevHunter;
  }
});

test('3. Mocked-Guilds Live Diagnostics & Bounded 3-Stage ICP Workflow (Company -> Reviewer -> Scout -> PENDING_APPROVAL)', async () => {
  const originalFetch = globalThis.fetch;
  const prevEnabled = process.env.GUILDS_INTEGRATION_ENABLED;
  const prevBaseUrl = process.env.GUILDS_BASE_URL;

  process.env.GUILDS_INTEGRATION_ENABLED = 'true';
  process.env.GUILDS_BASE_URL = 'http://guilds.mock.local';

  const roles = ['gtm-scout', 'firmographic-analyst', 'buying-signal-tracker', 'dossier-architect'];
  const promptByRunId = new Map<string, string>();
  let runSeq = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const rawUrl = String(input);
    const url = new URL(rawUrl);

    if (url.hostname === 'guilds.mock.local') {
      if (url.pathname === '/api/guilds') {
        return new Response(JSON.stringify([{ id: 'guild-1', name: 'gtm-research-guild' }]));
      }
      if (url.pathname === '/api/orgs/org_home/models') {
        return new Response(
          JSON.stringify({
            default: 'openrouter/google/gemini-2.5-flash-lite',
            providers: [{ id: 'openrouter', connected: true }],
            models: [{ id: 'openrouter/google/gemini-2.5-flash-lite' }],
          })
        );
      }
      if (url.pathname === '/api/mcp/connections') {
        return new Response(JSON.stringify({ connections: [{ mcp_server_id: 'mcp_gtm', status: 'pending' }] }));
      }
      if (url.pathname === '/api/guilds/guild-1/agents') {
        return new Response(
          JSON.stringify(
            roles.map((name) => ({
              id: `agent-${name}`,
              name,
              config: { model: 'openrouter/google/gemini-2.5-flash-lite' },
            }))
          )
        );
      }
      if (url.pathname.startsWith('/api/agents/') && url.pathname.endsWith('/runs') && init?.method === 'POST') {
        const agentId = url.pathname.split('/')[3]!;
        const body = JSON.parse(String(init.body)) as { message: string };
        runSeq += 1;
        const runId = `mockrun_${agentId}_${runSeq}`;
        promptByRunId.set(runId, body.message);
        return new Response(JSON.stringify({ id: runId }));
      }
      if (url.pathname.startsWith('/api/runs/') && !url.pathname.endsWith('/messages')) {
        return new Response(JSON.stringify({ status: 'completed', generating: false }));
      }
      if (url.pathname.endsWith('/messages')) {
        const runId = url.pathname.split('/')[3]!;
        const prompt = promptByRunId.get(runId) || '';
        const reqMatch = prompt.match(/(\[request_id:[^\]]+\])/);
        const userTag = reqMatch?.[1] || '';

        let replyJson: any = {};
        if (runId.includes('agent-gtm-scout')) {
          replyJson = {
            icpName: 'Octavia Flow Target B2B ICP',
            targetIndustries: ['B2B SaaS', 'FinTech'],
            targetEmployeeRanges: ['50-200', '200-500'],
            geography: ['United States', 'United Kingdom'],
            painPoints: ['Manual ETL scripts breaking on schema drift'],
            useCases: ['Automated warehouse ELT replication', 'Reverse ETL activation'],
            buyerRoles: ['CTO', 'Head of Data', 'VP Engineering'],
            buyingTriggers: ['Hiring Data Engineers', 'Snowflake adoption'],
            disqualifyingCriteria: ['Companies under 10 employees with no data infrastructure'],
            requiredTechnologies: ['PostgreSQL', 'Snowflake'],
            negativeTechnologies: ['Legacy On-Prem Mainframe'],
            assumptions: ['Target operates transactional SQL stores needing warehouse sync'],
          };
        } else if (runId.includes('agent-firmographic-analyst')) {
          replyJson = {
            domain: 'octaviaflow.com',
            name: 'Octavia Flow',
            industry: 'Data Infrastructure & ETL',
            description: 'Automated ETL/ELT pipelines and cloud warehouse sync engine.',
            products: ['Real-Time CDC Connectors', 'Reverse ETL Engine'],
            valuePropositions: ['Eliminate fragile manual cron ETL scripts'],
            technologies: [{ name: 'PostgreSQL', category: 'Database' }],
            evidence: [
              {
                category: 'PRODUCT_LAUNCH',
                claim: 'Supports automated real-time ELT sync pipelines for Snowflake and BigQuery.',
                sourceUrl: 'https://octaviaflow.com/platform',
                publicationDate: '2026-10-01T00:00:00Z',
                isFactVsInference: 'FACT',
                confidenceScore: 90,
              },
            ],
            unknownFields: ['Exact employee headcount'],
          };
        } else if (runId.includes('agent-dossier-architect')) {
          if (prompt.includes('CONTRA') || prompt.includes('Diagnostic Verification Task')) {
            replyJson = {
              rejectedClaims: ['Claim 3 unsupported 10x ROI hype'],
              contradictions: ['Conflicting founding years (2021 Austin vs 2015 Berlin)'],
              validClaimsCount: 1,
            };
          } else {
            replyJson = {
              approvedClaims: [
                {
                  claim: 'Supports automated real-time ELT sync pipelines for Snowflake and BigQuery.',
                  sourceUrl: 'https://octaviaflow.com/platform',
                  classification: 'FACT',
                  confidenceScore: 90,
                },
              ],
              rejectedClaims: [],
              contradictions: [],
              missingInformation: ['Verified customer count'],
              verdict: 'VALIDATED',
            };
          }
        }

        return new Response(
          JSON.stringify([
            { payload: { role: 'user', content: `${userTag} prompt` } },
            { payload: { role: 'assistant', content: JSON.stringify(replyJson) } },
          ])
        );
      }
      return new Response('Not found', { status: 404 });
    }

    // Mock external domain HTTP probe safely
    if (url.hostname === 'octaviaflow.com' || url.hostname === 'stripe.com') {
      return new Response('<html><head><title>Octavia Flow | ETL</title><meta name="description" content="ETL platform" /></head></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }

    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  try {
    // 3a. Live Scout diagnostic
    const scoutReport = await agentDiagnosticService.testScoutAgent('live', 'test_ws');
    assert.equal(scoutReport.currentTestResult, 'PASSED');
    assert.ok(scoutReport.guildsRunId?.startsWith('mockrun_agent-gtm-scout'));
    assert.ok(ScoutIcpOutputSchema.safeParse(scoutReport.outputSample).success);

    // 3b. Live Evidence Reviewer diagnostic (deterministic + LLM)
    const reviewerReport = await agentDiagnosticService.testEvidenceReviewerAgent('live', 'test_ws');
    assert.equal(reviewerReport.currentTestResult, 'PASSED');
    assert.ok(reviewerReport.outputSample?.llmSemanticAudit);

    // 3c. Bounded Workflow: Company -> Reviewer -> Scout -> PENDING_APPROVAL ICP
    const wfResult = await icpWorkflowService.runCompanyToIcpWorkflow({
      name: 'Octavia Flow',
      domain: 'octaviaflow.com',
      productDescription: 'ETL automation platform',
      workspaceId: 'test_ws',
      idempotencyKey: 'idem_octavia_v1',
    });

    assert.equal(wfResult.workflow.status, 'COMPLETED');
    assert.equal(wfResult.workflow.stages.length, 3);
    assert.ok(wfResult.workflow.stages.every((s) => s.status === 'COMPLETED'));
    assert.ok(wfResult.draftIcp, 'Workflow must produce a draft ICP');
    assert.equal(wfResult.draftIcp.status, 'PENDING_APPROVAL', 'Draft ICP must stay PENDING_APPROVAL until approved');
    assert.equal(wfResult.draftIcp.is_active, false);

    // Confirm active ICP is NOT auto-activated before approval
    const beforeApprove = await icpRepository.getActiveIcp('test_ws');
    assert.equal(beforeApprove, null);

    // 3d. Idempotency check returns existing completed run without duplicate execution
    const retryRes = await icpWorkflowService.runCompanyToIcpWorkflow({
      name: 'Octavia Flow',
      domain: 'octaviaflow.com',
      workspaceId: 'test_ws',
      idempotencyKey: 'idem_octavia_v1',
    });
    assert.equal(retryRes.deduplicatedFromIdempotencyKey, true);
    assert.equal(retryRes.workflow.id, wfResult.workflow.id);

    // 3e. Explicit user approval activates the draft ICP (workspace-isolated)
    const wrongWsApprove = await icpRepository.approveIcp(wfResult.draftIcp.id, 'other_ws');
    assert.equal(wrongWsApprove, null, 'Cross-workspace ICP approval must be denied');

    const approved = await icpRepository.approveIcp(wfResult.draftIcp.id, 'test_ws', 'qa_operator');
    assert.equal(approved?.status, 'APPROVED');
    assert.equal(approved?.is_active, true);

    const activeAfter = await icpRepository.getActiveIcp('test_ws');
    assert.equal(activeAfter?.id, wfResult.draftIcp.id);

    // 3f. Reject clears active flag
    const rejected = await icpRepository.rejectIcp(wfResult.draftIcp.id, 'test_ws', 'Needs narrower geo');
    assert.equal(rejected?.status, 'REJECTED');
    assert.equal(rejected?.is_active, false);
  } finally {
    await db.query(`DELETE FROM workspaces WHERE id = 'test_ws';`).catch(() => {});
    globalThis.fetch = originalFetch;
    if (prevEnabled !== undefined) process.env.GUILDS_INTEGRATION_ENABLED = prevEnabled;
    else delete process.env.GUILDS_INTEGRATION_ENABLED;
    if (prevBaseUrl !== undefined) process.env.GUILDS_BASE_URL = prevBaseUrl;
    else delete process.env.GUILDS_BASE_URL;
  }
});

test('4. Natural-Language Query Parsing: Structured plan extraction', async () => {
  const { credentialVault } = await import('../services/credentialVault.js');
  const prevEnabled = process.env.GUILDS_INTEGRATION_ENABLED;
  const prevStrict = process.env.BYOK_STRICT_ISOLATION;
  const ws = 'ws_query_plan_unit';

  process.env.GUILDS_INTEGRATION_ENABLED = 'false';
  process.env.BYOK_STRICT_ISOLATION = 'true';
  credentialVault.clearCacheForTests(ws);

  try {
    const testPrompt =
      'Find 50-250 employee B2B SaaS companies in the US and UK using Snowflake and PostgreSQL, actively hiring data engineers. Target CTO and VP of Engineering.';

    const plan = await queryPlanner.parsePrompt(testPrompt, ws);
    assert.ok(plan.targetIndustries.includes('B2B SaaS'));
    assert.ok(plan.geography.includes('United States') || plan.geography.includes('United Kingdom'));
    assert.ok(plan.minEmployees === 50 && plan.maxEmployees === 250);
    assert.ok(plan.relevantTechnologies.includes('Snowflake'));
    assert.ok(plan.relevantTechnologies.includes('PostgreSQL'));
    assert.ok(plan.decisionMakers.some((r) => r.includes('CTO') || r.includes('Engineering')));
    assert.ok(plan.buyingTriggers.some((t) => t.includes('hiring')));
  } finally {
    credentialVault.clearCacheForTests(ws);
    if (prevEnabled !== undefined) process.env.GUILDS_INTEGRATION_ENABLED = prevEnabled;
    else delete process.env.GUILDS_INTEGRATION_ENABLED;
    if (prevStrict !== undefined) process.env.BYOK_STRICT_ISOLATION = prevStrict;
    else delete process.env.BYOK_STRICT_ISOLATION;
  }
});

test('5. Deterministic Scoring Reproducibility & Truthful Labels', () => {
  const company: Company = {
    domain: 'testscale.io',
    name: 'TestScale',
    websiteUrl: 'https://testscale.io',
    industry: 'B2B SaaS',
    employeeCount: 150,
    employeeRange: '50-200 employees',
    description: 'High-growth cloud software company',
    headquarters: { city: 'New York', country: 'United States' },
    lastEnrichedAt: new Date().toISOString(),
  };

  const contacts: ContactPerson[] = [
    {
      companyDomain: 'testscale.io',
      fullName: 'Jane Doe',
      title: 'VP of Engineering',
      department: 'Engineering',
      seniority: 'VP',
      confidenceScore: 95,
      contactPoints: [
        {
          type: 'email',
          value: 'jane@testscale.io',
          verificationStatus: 'verified',
          source: 'Apollo',
        },
      ],
    },
  ];

  const techs: TechObservation[] = [
    {
      name: 'PostgreSQL',
      category: 'DevOps & Infrastructure',
      status: 'Observed',
      detectedVia: 'HTTP_HEADER',
      evidence: 'Server header indicates active cloud PostgreSQL connection',
      confidenceScore: 90,
      lastSeenAt: new Date().toISOString(),
    },
  ];

  const signals: SignalItem[] = [
    {
      type: 'HIRING',
      title: 'Hiring Staff Data Engineer',
      summary: 'Expanding data platform',
      sourceUrl: 'https://testscale.io/careers',
      publishedAt: new Date().toISOString(),
      discoveredAt: new Date().toISOString(),
      confidence: 90,
      relevanceScore: 85,
    },
  ];

  const icp: ICPProfile = {
    name: 'Standard SaaS ICP',
    serviceOffering: 'Data sync automation',
    targetIndustries: ['B2B SaaS'],
    targetEmployeeRange: ['50-200'],
    targetRoles: ['VP of Engineering', 'CTO'],
    requiredTechnologies: ['PostgreSQL'],
    negativeTechnologies: [],
    weightFit: 0.55,
    weightIntent: 0.45,
  };

  const score1 = calculateDossierScores(company, contacts, techs, signals, icp);
  const score2 = calculateDossierScores(company, contacts, techs, signals, icp);

  assert.equal(score1.priorityScore, score2.priorityScore);
  assert.equal(score1.icpFitScore, score2.icpFitScore);
  assert.equal(score1.buyingIntentScore, score2.buyingIntentScore);
  assert.equal(score1.dataConfidenceScore, score2.dataConfidenceScore);
  assert.ok(score1.priorityScore >= 0 && score1.priorityScore <= 100);
});

test('6. Decision-Maker live diagnostic passes with Apollo Free-plan (org enrich 200 + people 403) via Guilds persona mode while blocking invalid Apollo keys', async () => {
  const { credentialVault } = await import('../services/credentialVault.js');
  const originalFetch = globalThis.fetch;
  const prevEnabled = process.env.GUILDS_INTEGRATION_ENABLED;
  const prevBaseUrl = process.env.GUILDS_BASE_URL;
  const prevStrict = process.env.BYOK_STRICT_ISOLATION;
  const prevMode = process.env.LLM_RUNTIME_MODE;

  const ws = 'ws_diag_apollo_free_test';
  let simulateInvalidApollo = false;
  let seq = 0;

  process.env.GUILDS_INTEGRATION_ENABLED = 'true';
  process.env.GUILDS_BASE_URL = 'http://guilds.contactdiag.mock';
  process.env.BYOK_STRICT_ISOLATION = 'true';
  process.env.LLM_RUNTIME_MODE = 'guilds';

  credentialVault.clearCacheForTests(ws);
  credentialVault.saveCredentials(ws, {
    llmProvider: 'openrouter',
    llmModel: 'meta/muse-ember-1.1:free',
    openrouterApiKey: 'sk-or-test-key-123456',
    apolloApiKey: 'aplo-free-tier-mock-key',
  });

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));

    if (url.hostname === 'guilds.contactdiag.mock') {
      if (url.pathname === '/api/guilds') {
        return new Response(JSON.stringify([{ id: 'g-cd', name: 'gtm-research-guild' }]));
      }
      if (url.pathname === '/api/orgs/org_home/models') {
        return new Response(
          JSON.stringify({
            default: 'openrouter/meta/muse-ember-1.1:free',
            providers: [{ id: 'openrouter', connected: true }],
            models: [{ id: 'openrouter/meta/muse-ember-1.1:free' }],
          })
        );
      }
      if (url.pathname === '/api/mcp/connections') {
        return new Response(JSON.stringify({ connections: [{ mcp_server_id: 'mcp_gtm', status: 'connected' }] }));
      }
      if (url.pathname === '/api/guilds/g-cd/agents') {
        return new Response(
          JSON.stringify(
            ['gtm-scout', 'firmographic-analyst', 'buying-signal-tracker', 'dossier-architect'].map((name) => ({
              id: `ag-${name}`,
              name,
              config: { model: 'openrouter/meta/muse-ember-1.1:free' },
            }))
          )
        );
      }
      if (url.pathname.endsWith('/runs') && init?.method === 'POST') {
        seq += 1;
        return new Response(JSON.stringify({ id: `mockrun_contact_${seq}` }));
      }
      if (url.pathname.startsWith('/api/runs/') && !url.pathname.endsWith('/messages')) {
        return new Response(JSON.stringify({ status: 'completed', generating: false }));
      }
      if (url.pathname.endsWith('/messages')) {
        return new Response(
          JSON.stringify([
            {
              payload: {
                role: 'assistant',
                content: JSON.stringify({
                  domain: 'github.com',
                  contacts: [],
                  contactStatus: 'UNAVAILABLE',
                  recommendedBuyerPersonas: ['VP Engineering', 'Head of Platform'],
                  buyingSignals: ['Hiring platform reliability engineers'],
                }),
              },
            },
          ])
        );
      }
      return new Response('Not found', { status: 404 });
    }

    if (url.hostname === 'api.apollo.io' && url.pathname === '/v1/organizations/enrich') {
      if (simulateInvalidApollo) {
        return new Response(JSON.stringify({ error: 'Invalid API key' }), { status: 401 });
      }
      return new Response(
        JSON.stringify({
          organization: {
            name: 'GitHub',
            industry: 'Computer Software',
            estimated_num_employees: 3000,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url.hostname === 'api.apollo.io' && url.pathname === '/v1/mixed_people/search') {
      return new Response(
        JSON.stringify({
          error:
            'The api/v1/mixed_people/search API is not included in your Free plan and is not accessible, even with a master key.',
        }),
        { status: 403, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url.hostname === 'github.com') {
      return new Response('<html><head><title>GitHub</title></head></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }

    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  try {
    // Valid Apollo Free key: organizations/enrich succeeds while mixed_people/search returns 403
    const freeReport = await agentDiagnosticService.testDecisionMakerAgent('live', ws);
    assert.equal(freeReport.currentTestResult, 'PASSED');
    assert.equal(freeReport.guildsRunId, 'mockrun_contact_1');
    assert.equal(freeReport.outputSample?.contactCount, 0);
    assert.equal(freeReport.outputSample?.contactStatus, 'UNAVAILABLE');
    assert.equal(freeReport.outputSample?.mode, 'PERSONA_AND_SIGNALS_FREE_TIER');

    // Invalid Apollo key: organizations/enrich fails 401 -> must stay BLOCKED without running Guilds
    simulateInvalidApollo = true;
    const blockedReport = await agentDiagnosticService.testDecisionMakerAgent('live', ws);
    assert.equal(blockedReport.currentTestResult, 'BLOCKED');
    assert.equal(blockedReport.guildsRunId, null);
    assert.match(blockedReport.sanitizedError || '', /401|Invalid API key/i);
  } finally {
    credentialVault.clearCacheForTests(ws);
    await db.query(`DELETE FROM agent_diagnostic_runs WHERE workspace_id = $1;`, [ws]).catch(() => {});
    await db.query(`DELETE FROM workspaces WHERE id = $1;`, [ws]).catch(() => {});
    globalThis.fetch = originalFetch;
    if (prevEnabled !== undefined) process.env.GUILDS_INTEGRATION_ENABLED = prevEnabled;
    else delete process.env.GUILDS_INTEGRATION_ENABLED;
    if (prevBaseUrl !== undefined) process.env.GUILDS_BASE_URL = prevBaseUrl;
    else delete process.env.GUILDS_BASE_URL;
    if (prevStrict !== undefined) process.env.BYOK_STRICT_ISOLATION = prevStrict;
    else delete process.env.BYOK_STRICT_ISOLATION;
    if (prevMode !== undefined) process.env.LLM_RUNTIME_MODE = prevMode;
    else delete process.env.LLM_RUNTIME_MODE;
  }
});

test('7. Failed Stage-3 SCOUT_ICP workflow exposes Stage-1 portfolio on GET and resumes cleanly from SCOUT_ICP on POST /v1/workflows/:runId/retry', async () => {
  const Fastify = (await import('fastify')).default;
  const { registerGtmRoutes } = await import('../routes/gtmRoutes.js');
  const { workflowRepository } = await import('../db/repositories/workflowRepository.js');
  const { portfolioRepository } = await import('../db/repositories/portfolioRepository.js');
  const { credentialVault } = await import('../services/credentialVault.js');

  const prevEnabled = process.env.GUILDS_INTEGRATION_ENABLED;
  const prevBaseUrl = process.env.GUILDS_BASE_URL;
  const prevStrict = process.env.BYOK_STRICT_ISOLATION;
  const prevMaster = process.env.CREDENTIALS_MASTER_KEY;
  const prevAuthMode = process.env.AUTH_MODE;
  const prevMode = process.env.LLM_RUNTIME_MODE;
  const originalFetch = globalThis.fetch;

  const ws = 'ws_wf_resume_test';
  const runId = 'wf_resume_stage3_test';
  const executedRoles: string[] = [];

  process.env.GUILDS_INTEGRATION_ENABLED = 'true';
  process.env.GUILDS_BASE_URL = 'http://guilds.resume.mock';
  process.env.BYOK_STRICT_ISOLATION = 'true';
  process.env.CREDENTIALS_MASTER_KEY = 'master_key_for_wf_resume_test_32ch';
  process.env.LLM_RUNTIME_MODE = 'guilds';
  delete process.env.AUTH_MODE;

  credentialVault.clearCacheForTests(ws);

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method || 'GET').toUpperCase();

    if (url.hostname === 'guilds.resume.mock') {
      if (url.pathname === '/api/guilds') {
        return new Response(JSON.stringify([{ id: 'g-res', name: 'gtm-research-guild' }]));
      }
      if (url.pathname === '/api/orgs/org_home/models') {
        return new Response(
          JSON.stringify({
            default: 'openrouter/meta/muse-ember-1.1:free',
            providers: [{ id: 'openrouter', connected: true }],
            models: [{ id: 'openrouter/meta/muse-ember-1.1:free' }],
          })
        );
      }
      if (url.pathname === '/api/mcp/connections') {
        return new Response(JSON.stringify({ connections: [{ mcp_server_id: 'mcp_gtm', status: 'connected' }] }));
      }
      if (url.pathname === '/api/guilds/g-res/agents') {
        return new Response(
          JSON.stringify(
            ['gtm-scout', 'firmographic-analyst', 'buying-signal-tracker', 'dossier-architect'].map((name) => ({
              id: `ag_${name}`,
              name,
              config: { model: 'openrouter/meta/muse-ember-1.1:free' },
            }))
          )
        );
      }
      if (url.pathname.startsWith('/api/agents/') && url.pathname.endsWith('/runs') && method === 'POST') {
        const agentId = decodeURIComponent(url.pathname.split('/')[3] || '');
        const role = agentId.replace(/^ag_/, '');
        executedRoles.push(role);
        return new Response(JSON.stringify({ id: `run_resumed_${role}` }));
      }
      if (url.pathname.startsWith('/api/runs/') && !url.pathname.endsWith('/messages')) {
        return new Response(JSON.stringify({ status: 'completed', generating: false }));
      }
      if (url.pathname.endsWith('/messages')) {
        return new Response(
          JSON.stringify([
            {
              payload: {
                role: 'assistant',
                content: JSON.stringify({
                  icpName: 'Octaviaflow Enterprise Data ICP',
                  targetIndustries: ['B2B SaaS', 'Data Engineering'],
                  targetEmployeeRanges: ['50-200', '200-500'],
                  geography: ['United States'],
                  painPoints: ['Fragile manual ETL pipelines'],
                  useCases: ['Automated ELT sync'],
                  buyerRoles: ['Head of Data', 'CTO'],
                  buyingTriggers: ['Warehouse migration'],
                  disqualifyingCriteria: ['No SQL infrastructure'],
                  requiredTechnologies: ['Google Workspace'],
                  negativeTechnologies: [],
                  assumptions: ['Targets B2B data teams'],
                }),
              },
            },
          ])
        );
      }
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  const app = Fastify();
  await registerGtmRoutes(app);

  try {
    await db.initialize();
    await credentialVault.saveCredentialsAsync(ws, {
      llmProvider: 'openrouter',
      llmModel: 'meta/muse-ember-1.1:free',
      openrouterApiKey: 'sk-or-resume-test-key-123',
      tavilyApiKey: 'tvly-resume-test-key-123',
      apolloApiKey: 'aplo-resume-test-key-123',
    });

    await portfolioRepository.upsertPortfolio({
      id: `port_user_${ws}_octaviaflow_com`,
      workspace_id: ws,
      portfolio_type: 'USER_COMPANY',
      domain: 'octaviaflow.com',
      name: 'Octaviaflow',
      description: 'ETL/ELT platform',
      industry: 'ETL/ELT platform',
      products_summary: [],
      target_market: {},
      verified_facts: [{ fact: 'ETL/ELT platform', source: 'https://octaviaflow.com/', isVerified: true }],
      status: 'ACTIVE',
    });

    await workflowRepository.saveWorkflowRun({
      id: runId,
      workspace_id: ws,
      workflow_type: 'COMPANY_TO_ICP',
      status: 'FAILED',
      current_stage: 'SCOUT_ICP',
      input_payload: {
        name: 'Octaviaflow',
        domain: 'octaviaflow.com',
        productDescription: 'ETL/ELT platform',
      },
      stages: [
        {
          stage: 'COMPANY_INTELLIGENCE',
          agentId: 'agent_researcher',
          agentName: 'firmographic-analyst',
          status: 'COMPLETED',
          guildsRunId: 'r_stage1_old',
          output: {
            domain: 'octaviaflow.com',
            name: 'Octaviaflow',
            industry: 'ETL/ELT platform',
            description: 'ETL/ELT platform',
            products: [],
            customerPainsSolved: [],
            valuePropositions: [],
            technologies: [{ name: 'Google Workspace', category: 'Email & Productivity' }],
            evidence: [
              {
                category: 'PRODUCT_LAUNCH',
                claim: 'ETL/ELT platform',
                sourceUrl: 'https://octaviaflow.com/',
                isFactVsInference: 'FACT',
                confidenceScore: 75,
              },
            ],
            unknownFields: [],
          },
        },
        {
          stage: 'EVIDENCE_REVIEWER',
          agentId: 'agent_reviewer',
          agentName: 'dossier-architect',
          status: 'COMPLETED',
          guildsRunId: 'r_stage2_old',
          output: {
            approvedClaims: [
              {
                claim: 'ETL/ELT platform',
                sourceUrl: 'https://octaviaflow.com/',
                classification: 'FACT',
                confidenceScore: 75,
              },
            ],
            rejectedClaims: [],
            contradictions: [],
            missingInformation: [],
            verdict: 'VALIDATED',
          },
        },
        {
          stage: 'SCOUT_ICP',
          agentId: 'agent_scout',
          agentName: 'gtm-scout',
          status: 'FAILED',
          guildsRunId: 'r_stage3_failed',
          error: 'Guilds generation error (LLMError): Connection error.',
        },
      ],
      output_icp_id: null,
      error_message: 'Guilds generation error (LLMError): Connection error.',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
    });

    // 1. GET /v1/workflows/:runId returns saved Stage-1 portfolio even while workflow failed at Stage 3
    const getRes = await app.inject({
      method: 'GET',
      url: `/v1/workflows/${runId}?workspaceId=${ws}`,
    });
    assert.equal(getRes.statusCode, 200);
    const getJson = getRes.json();
    assert.equal(getJson.status, 'FAILED');
    assert.equal(getJson.portfolio?.domain, 'octaviaflow.com');

    // 2. POST /v1/workflows/:runId/retry resumes directly at SCOUT_ICP without re-running Stage 1 or Stage 2
    const retryRes = await app.inject({
      method: 'POST',
      url: `/v1/workflows/${runId}/retry`,
      payload: { workspaceId: ws, async: false },
    });
    assert.equal(retryRes.statusCode, 200);
    const retryJson = retryRes.json();
    assert.equal(retryJson.workflow.status, 'COMPLETED');
    assert.deepEqual(executedRoles, ['gtm-scout']);
    assert.equal(retryJson.draftIcp?.status, 'PENDING_APPROVAL');
    assert.equal(retryJson.draftIcp?.workflow_run_id, runId);
  } finally {
    await app.close().catch(() => {});
    credentialVault.clearCacheForTests(ws);
    await db.query(`DELETE FROM icp_profiles WHERE workspace_id = $1;`, [ws]).catch(() => {});
    await db.query(`DELETE FROM workflow_runs WHERE workspace_id = $1;`, [ws]).catch(() => {});
    await db.query(`DELETE FROM company_portfolios WHERE workspace_id = $1;`, [ws]).catch(() => {});
    await db.query(`DELETE FROM workspace_credentials WHERE workspace_id = $1;`, [ws]).catch(() => {});
    await db.query(`DELETE FROM workspaces WHERE id = $1;`, [ws]).catch(() => {});
    globalThis.fetch = originalFetch;
    if (prevEnabled !== undefined) process.env.GUILDS_INTEGRATION_ENABLED = prevEnabled;
    else delete process.env.GUILDS_INTEGRATION_ENABLED;
    if (prevBaseUrl !== undefined) process.env.GUILDS_BASE_URL = prevBaseUrl;
    else delete process.env.GUILDS_BASE_URL;
    if (prevStrict !== undefined) process.env.BYOK_STRICT_ISOLATION = prevStrict;
    else delete process.env.BYOK_STRICT_ISOLATION;
    if (prevMaster !== undefined) process.env.CREDENTIALS_MASTER_KEY = prevMaster;
    else delete process.env.CREDENTIALS_MASTER_KEY;
    if (prevAuthMode !== undefined) process.env.AUTH_MODE = prevAuthMode;
    else delete process.env.AUTH_MODE;
    if (prevMode !== undefined) process.env.LLM_RUNTIME_MODE = prevMode;
    else delete process.env.LLM_RUNTIME_MODE;
  }
});
