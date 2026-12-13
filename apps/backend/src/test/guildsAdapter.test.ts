import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GuildsAdapter } from '../services/guildsAdapter.js';
import { enrichmentOrchestrator } from '../services/enrichmentOrchestrator.js';

test('prospect research executes the four configured Guilds agents and records their responses', async () => {
  const originalFetch = globalThis.fetch;
  const originalRunEnrichment = enrichmentOrchestrator.runEnrichmentJob;
  const originalEnv = {
    GUILDS_INTEGRATION_ENABLED: process.env.GUILDS_INTEGRATION_ENABLED,
    GUILDS_BASE_URL: process.env.GUILDS_BASE_URL,
    GUILDS_USER_ID: process.env.GUILDS_USER_ID,
    GUILDS_GUILD_ID: process.env.GUILDS_GUILD_ID,
    GUILDS_RUN_TIMEOUT_MS: process.env.GUILDS_RUN_TIMEOUT_MS,
    GUILDS_RUN_MONITOR_TIMEOUT_MS: process.env.GUILDS_RUN_MONITOR_TIMEOUT_MS,
  };
  const roles = ['gtm-scout', 'firmographic-analyst', 'buying-signal-tracker', 'dossier-architect'];
  const launchedRoles: string[] = [];
  let architectPrompt = '';
  let scoutPrompt = '';
  let simulateRateLimit = false;
  let simulateScoutTimeout = false;
  let simulateBusyFirmographic = false;
  let scoutPollCount = 0;
  const adapter = new GuildsAdapter();

  process.env.GUILDS_INTEGRATION_ENABLED = 'true';
  process.env.GUILDS_BASE_URL = 'http://guilds.test';
  process.env.GUILDS_USER_ID = 'test-operator';
  process.env.GUILDS_RUN_TIMEOUT_MS = '1000';
  process.env.GUILDS_RUN_MONITOR_TIMEOUT_MS = '1000';
  delete process.env.GUILDS_GUILD_ID;
  enrichmentOrchestrator.runEnrichmentJob = () => new Promise<never>(() => {});

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/guilds') {
      assert.equal(new Headers(init?.headers).get('X-Guilds-User'), 'test-operator');
      return new Response(JSON.stringify([{ id: 'guild-1', name: 'gtm-research-guild' }]));
    }
    if (url.pathname === '/api/guilds/guild-1/agents') {
      return new Response(JSON.stringify(roles.map((name) => ({ id: `id-${name}`, name }))));
    }
    if (url.pathname.startsWith('/api/agents/') && url.pathname.endsWith('/runs')) {
      const agentId = url.pathname.split('/')[3]!;
      const role = roles.find((name) => `id-${name}` === agentId);
      assert.ok(role, `Unexpected agent ID ${agentId}`);
      if ((!init?.method || init.method === 'GET') && simulateBusyFirmographic && role === 'firmographic-analyst') {
        return new Response(JSON.stringify([{
          id: 'existing-firmographic-run',
          status: 'active',
          generating: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }]));
      }
      if (init?.method === 'POST' && simulateBusyFirmographic && role === 'firmographic-analyst') {
        return new Response(JSON.stringify({ error: 'Agent is busy' }), { status: 409 });
      }
      launchedRoles.push(role);
      const body = JSON.parse(String(init?.body)) as { message: string };
      if (role === 'dossier-architect') architectPrompt = body.message;
      if (role === 'gtm-scout') scoutPrompt = body.message;
      return new Response(JSON.stringify({ id: `run-${role}` }));
    }
    if (url.pathname.startsWith('/api/runs/') && !url.pathname.endsWith('/messages')) {
      if (simulateRateLimit) {
        return new Response(JSON.stringify({
          status: 'active',
          generating: false,
          errors: { message: 'Model request quota exceeded', error_type: 'LLMError' },
        }));
      }
      if (simulateScoutTimeout && url.pathname.endsWith('/run-gtm-scout')) {
        scoutPollCount += 1;
        return new Response(JSON.stringify(scoutPollCount === 1
          ? { status: 'active', generating: true }
          : { status: 'completed', generating: false }));
      }
      return new Response(JSON.stringify({ status: 'completed', generating: false }));
    }
    if (url.pathname.endsWith('/messages')) {
      const runId = url.pathname.split('/')[3]!;
      if (runId === 'existing-firmographic-run') {
        return new Response(JSON.stringify([
          { payload: { role: 'assistant', content: 'Old unrelated company summary.' } },
          { payload: { role: 'user', content: 'Run fresh research for octaviaflow.com.' } },
          { payload: { role: 'assistant', content: 'I am checking the company tools.' } },
          { payload: {
            role: 'assistant',
            content: 'Audit complete. Full details saved to: org/org_home/guilds/guild-1/octaviaflow-report.md',
          } },
        ]));
      }
      return new Response(JSON.stringify([
        { payload: { role: 'assistant', content: `${runId} result` } },
      ]));
    }
    if (url.pathname === '/api/guilds/guild-1/files/octaviaflow-report.md') {
      return new Response(JSON.stringify({
        path: 'octaviaflow-report.md',
        content: '## Verified company findings\nCloudflare edge and Google Workspace MX records were observed.',
      }));
    }
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const job = await adapter.startResearch('example.com', {});
    const deadline = Date.now() + 3000;
    let finalJob = await adapter.getResearchStatus(job.id);
    while (finalJob?.guildsRun?.status === 'active' || finalJob?.guildsRun?.status === 'pending') {
      assert.ok(Date.now() < deadline, 'Guilds agent runs should finish before the test deadline');
      await new Promise((resolve) => setTimeout(resolve, 5));
      finalJob = await adapter.getResearchStatus(job.id);
    }

    assert.deepEqual(launchedRoles, roles);
    assert.equal(finalJob?.guildsRun?.status, 'completed');
    assert.equal(finalJob?.guildsRun?.agents?.length, 4);
    assert.ok(finalJob?.guildsRun?.agents?.every((agent) => agent.status === 'completed' && agent.runId));
    assert.ok(finalJob?.guildsRun?.response?.includes('run-gtm-scout result'));
    assert.ok(finalJob?.guildsRun?.response?.includes('run-dossier-architect result'));
    assert.ok(scoutPrompt.includes('NEW live research run'));
    assert.ok(scoutPrompt.includes('gtm_get_company_profile'));
    assert.ok(scoutPrompt.includes('Do not use saved Guild notes'));
    assert.ok(architectPrompt.includes('run-firmographic-analyst result'));
    assert.ok(architectPrompt.includes('run-buying-signal-tracker result'));

    simulateBusyFirmographic = true;
    const recoveredJob = await adapter.startResearch('octaviaflow.com', {});
    const recoveredDeadline = Date.now() + 3000;
    let recoveredState = await adapter.getResearchStatus(recoveredJob.id);
    while (recoveredState?.guildsRun?.status === 'active' || recoveredState?.guildsRun?.status === 'pending') {
      assert.ok(Date.now() < recoveredDeadline, 'A matching Guilds run should be recovered after HTTP 409');
      await new Promise((resolve) => setTimeout(resolve, 5));
      recoveredState = await adapter.getResearchStatus(recoveredJob.id);
    }
    const recoveredAgent = recoveredState?.guildsRun?.agents?.find(
      (agent) => agent.agentName === 'firmographic-analyst'
    );
    assert.equal(recoveredAgent?.status, 'completed');
    assert.equal(recoveredAgent?.runId, 'existing-firmographic-run');
    assert.equal(
      recoveredAgent?.response,
      '## Verified company findings\nCloudflare edge and Google Workspace MX records were observed.'
    );
    simulateBusyFirmographic = false;

    simulateRateLimit = true;
    const rateLimitedJob = await adapter.startResearch('example.org', {});
    const errorDeadline = Date.now() + 3000;
    let rateLimitedState = await adapter.getResearchStatus(rateLimitedJob.id);
    while (rateLimitedState?.guildsRun?.status === 'active' || rateLimitedState?.guildsRun?.status === 'pending') {
      assert.ok(Date.now() < errorDeadline, 'Guilds generation error should be reported promptly');
      await new Promise((resolve) => setTimeout(resolve, 5));
      rateLimitedState = await adapter.getResearchStatus(rateLimitedJob.id);
    }
    assert.equal(rateLimitedState?.guildsRun?.status, 'failed');
    assert.ok(rateLimitedState?.guildsRun?.agents?.every((agent) => agent.error?.includes('Model request quota exceeded')));

    simulateRateLimit = false;
    const companyUpdates: NonNullable<typeof rateLimitedState>['guildsRun'][] = [];
    const companyRun = await adapter.startCompanyResearch('openai.com', ['CTO'], async (state) => {
      companyUpdates.push({
        ...state,
        agents: state.agents?.map((agent) => ({ ...agent })),
      });
    });
    assert.equal(companyRun.status, 'pending');
    const companyDeadline = Date.now() + 3000;
    while (!['completed', 'partial', 'failed', 'unavailable'].includes(companyUpdates.at(-1)?.status || '')) {
      assert.ok(Date.now() < companyDeadline, 'My Company Guilds runs should persist a terminal status');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const persistedCompanyRun = companyUpdates.at(-1);
    assert.equal(persistedCompanyRun?.status, 'completed');
    assert.equal(persistedCompanyRun?.agents?.length, 4);
    assert.ok(persistedCompanyRun?.agents?.every((agent) => agent.status === 'completed'));
    assert.ok(persistedCompanyRun?.response?.includes('run-dossier-architect result'));

    simulateScoutTimeout = true;
    scoutPollCount = 0;
    process.env.GUILDS_RUN_TIMEOUT_MS = '100';
    const lateCompanyUpdates: typeof companyUpdates = [];
    const lateCompanyRun = await adapter.startCompanyResearch('example.net', ['CTO'], async (state) => {
      lateCompanyUpdates.push({
        ...state,
        agents: state.agents?.map((agent) => ({ ...agent })),
      });
    });
    assert.equal(lateCompanyRun.status, 'pending');
    const timeoutDeadline = Date.now() + 5000;
    while (!['completed', 'partial', 'failed', 'unavailable'].includes(lateCompanyUpdates.at(-1)?.status || '')) {
      assert.ok(Date.now() < timeoutDeadline, 'Other Guilds agents should still run after Scout times out');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.deepEqual(launchedRoles.slice(-4), roles);
    const lateCompanyState = lateCompanyUpdates.at(-1);
    assert.equal(lateCompanyState?.status, 'completed');
    assert.ok(lateCompanyState?.agents?.every((agent) => agent.status === 'completed'));
    assert.equal(lateCompanyState?.agents?.[0]?.response, 'run-gtm-scout result');
    assert.ok(lateCompanyUpdates.some((state) =>
      state?.status === 'active' && state.agents?.[0]?.error?.includes('continuing to monitor')
    ));
  } finally {
    globalThis.fetch = originalFetch;
    enrichmentOrchestrator.runEnrichmentJob = originalRunEnrichment;
    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
