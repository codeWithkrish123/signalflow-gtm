import test from 'node:test';
import assert from 'node:assert';
let gtmAdapter: any;

const BACKEND_URL = process.env.GTM_BACKEND_URL || 'http://127.0.0.1:4001';

test('1. Direct Backend REST Health: Responds with status ok', async () => {
  const res = await fetch(`${BACKEND_URL}/health`);
  assert.strictEqual(res.status, 200);
  const data = (await res.json()) as any;
  assert.strictEqual(data.status, 'ok');
  assert.strictEqual(data.service, 'SignalFlow GTM Backend');
});

test('2. Direct Tool Execution Endpoint (/v1/tools/execute): Dispatches without MCP framing', async () => {
  const res = await fetch(`${BACKEND_URL}/v1/tools/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tool: 'get_provider_usage_budget',
      args: {},
    }),
  });

  assert.strictEqual(res.status, 200);
  const json = (await res.json()) as any;
  assert.strictEqual(json.success, true);
  assert.strictEqual(json.tool, 'get_provider_usage_budget');
  assert.strictEqual(typeof json.data.totalQueriesExecuted, 'number');
  assert.strictEqual(json.data.rateLimitHealthy, true);
});

test('3. Direct Company Search REST Route (/v1/companies/search)', async () => {
  const res = await fetch(`${BACKEND_URL}/v1/companies/search?query=stripe.com`);
  assert.strictEqual(res.status, 200);
  const companies = (await res.json()) as any[];
  assert.ok(Array.isArray(companies));
  assert.ok(companies.length > 0);
  assert.strictEqual(companies[0].domain, 'stripe.com');
  assert.strictEqual(companies[0].name, 'Stripe');
});

test('4. Direct Technographics REST Route (/v1/companies/:domain/tech)', async () => {
  const res = await fetch(`${BACKEND_URL}/v1/companies/stripe.com/tech`);
  assert.strictEqual(res.status, 200);
  const data = (await res.json()) as any;
  assert.strictEqual(data.domain, 'stripe.com');
  assert.ok(Array.isArray(data.technologies));
  assert.ok(data.technologies.length > 0);
  const techNames = data.technologies.map((t: any) => t.name);
  assert.ok(techNames.includes('Google Workspace') || techNames.includes('Next.js'));
});

test('5. Native Guilds Connector Adapter: validate() and call() work directly without MCP', async (t) => {
  let mod: any;
  const jsAdapterUrl = new URL('../../../guilds/apps/orchestrator/src/connectors/gtm/adapter.js', import.meta.url).href;
  const tsAdapterUrl = new URL('../../../guilds/apps/orchestrator/src/connectors/gtm/adapter.ts', import.meta.url).href;
  try {
    mod = await import(jsAdapterUrl);
  } catch {
    try {
      mod = await import(tsAdapterUrl);
    } catch {
      t.skip('Skipping raw adapter source load in non-tsx runtime');
      return;
    }
  }
  gtmAdapter = mod?.default;
  if (!gtmAdapter) {
    t.skip('Guilds connector adapter not loaded');
    return;
  }


  const mockCtx: any = {
    http: globalThis.fetch,
  };

  // Test validate (ping)
  const validationResult = await gtmAdapter.validate?.({}, mockCtx);
  assert.strictEqual(validationResult, 'connected');

  // Test call search_companies directly through Guilds native adapter
  const searchResultStr = await gtmAdapter.call?.('search_companies', { query: 'stripe.com' }, {}, mockCtx);
  assert.ok(searchResultStr, 'Expected non-empty search result');
  const searchResult = JSON.parse(searchResultStr!);
  assert.ok(Array.isArray(searchResult));
  assert.strictEqual(searchResult[0].domain, 'stripe.com');

  // Test call get_technology_observations directly through Guilds native adapter
  const techResultStr = await gtmAdapter.call?.('get_technology_observations', { domain: 'stripe.com' }, {}, mockCtx);
  assert.ok(techResultStr, 'Expected non-empty tech observation result');
  const techResult = JSON.parse(techResultStr!);
  assert.strictEqual(techResult.domain, 'stripe.com');
  assert.ok(Array.isArray(techResult.technologies));
});
