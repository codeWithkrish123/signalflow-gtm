import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import { AuthService } from '../services/authService.js';
import { credentialVault } from '../services/credentialVault.js';
import { byokLlmRunner } from '../services/byokLlmRunner.js';
import { guildsAdapter } from '../services/guildsAdapter.js';
import { fetchHunterEmails } from '../services/adapters/hunterAdapter.js';
import { registerGtmRoutes } from '../routes/gtmRoutes.js';
import { registerEnrichmentRoutes } from '../routes/enrichment.js';
import { monitoringRepository } from '../db/repositories/monitoringRepository.js';
import { clearRateLimitBucketsForTest } from '../utils/rateLimit.js';
import { db } from '../db/connection.js';

after(async () => {
  await db.close();
});

test('1. AuthService hashes passwords securely, signs JWTs, and prevents workspaceId spoofing', async () => {
  const prevMode = process.env.AUTH_MODE;
  const prevSecret = process.env.AUTH_JWT_SECRET;
  process.env.AUTH_MODE = 'required';
  process.env.AUTH_JWT_SECRET = 'test_super_secure_jwt_secret_123456';

  try {
    const auth = new AuthService();
    const hash = auth.hashPassword('StrongPass!2026');
    assert.equal(auth.verifyPassword('StrongPass!2026', hash), true);
    assert.equal(auth.verifyPassword('WrongPass!2026', hash), false);

    const token = auth.signSessionToken({
      userId: 'usr_rohan',
      email: 'rohan@example.com',
      displayName: 'Rohan',
      workspaceId: 'ws_rohan',
      role: 'OWNER',
    });
    const decoded = auth.verifySessionToken(token);
    assert.equal(decoded?.workspaceId, 'ws_rohan');
    assert.equal(auth.verifySessionToken(`${token}tampered`), null);

    // Unauthenticated request in AUTH_MODE=required must fail closed with HTTP 401
    let sentStatus = 200;
    let sentBody: any = null;
    const unauthReply: any = {
      status(code: number) {
        sentStatus = code;
        return this;
      },
      send(payload: any) {
        sentBody = payload;
        return this;
      },
    };
    const denied = await auth.resolveAuthorizedWorkspace({ headers: {} } as any, unauthReply, 'ws_rohan');
    assert.equal(denied, null);
    assert.equal(sentStatus, 401);
    assert.match(sentBody?.error || '', /Authentication required/i);

    // Authenticated request attempting to spoof ?workspaceId=ws_neha MUST lock to session workspace ws_rohan
    const boundWs = await auth.resolveAuthorizedWorkspace(
      { headers: { cookie: `sf_session=${encodeURIComponent(token)}` } } as any,
      unauthReply,
      'ws_neha'
    );
    assert.equal(boundWs, 'ws_rohan');
  } finally {
    if (prevMode !== undefined) process.env.AUTH_MODE = prevMode;
    else delete process.env.AUTH_MODE;
    if (prevSecret !== undefined) process.env.AUTH_JWT_SECRET = prevSecret;
    else delete process.env.AUTH_JWT_SECRET;
  }
});

test('2. CredentialVault AES-256-GCM encryption roundtrip and BYOK_STRICT_ISOLATION owner key protection', async () => {
  const prevStrict = process.env.BYOK_STRICT_ISOLATION;
  const prevMaster = process.env.CREDENTIALS_MASTER_KEY;
  const prevHunter = process.env.HUNTER_API_KEY;
  const prevTavily = process.env.TAVILY_API_KEY;

  process.env.BYOK_STRICT_ISOLATION = 'true';
  process.env.CREDENTIALS_MASTER_KEY = 'master_key_for_byok_aes_gcm_test_32chars';
  process.env.HUNTER_API_KEY = 'owner_secret_hunter_key_should_never_leak';
  process.env.TAVILY_API_KEY = 'owner_secret_tavily_key_should_never_leak';

  try {
    credentialVault.clearCacheForTests('ws_visitor_empty');
    credentialVault.clearCacheForTests('ws_visitor_paid');

    // Public visitor WITHOUT saved keys must NEVER receive owner's .env API keys
    const emptyCreds = credentialVault.getCredentials('ws_visitor_empty');
    assert.equal(emptyCreds.hunterApiKey, '');
    assert.equal(emptyCreds.tavilyApiKey, '');
    assert.equal(emptyCreds.openrouterApiKey, '');

    const hunterCheck = await fetchHunterEmails('acme.io', emptyCreds.hunterApiKey);
    assert.equal(hunterCheck.source, 'unavailable');
    assert.match(hunterCheck.error?.message || '', /not configured/i);

    // Visitor WITH saved keys encrypts cleanly and hides raw secrets in masked status
    const saved = credentialVault.saveCredentials('ws_visitor_paid', {
      llmProvider: 'openrouter',
      llmModel: 'openai/gpt-4o-mini',
      openrouterApiKey: 'sk-or-v1-visitor-secret-token',
      tavilyApiKey: 'tvly-visitor-secret-token',
    });

    const encrypted = credentialVault.encryptCredentials(saved);
    assert.ok(encrypted.encryptedPayload.length > 20);
    assert.equal(encrypted.encryptedPayload.includes('sk-or-v1-visitor-secret-token'), false);

    const decrypted = credentialVault.decryptCredentials(encrypted);
    assert.equal(decrypted.openrouterApiKey, 'sk-or-v1-visitor-secret-token');
    assert.equal(decrypted.tavilyApiKey, 'tvly-visitor-secret-token');

    const masked = credentialVault.getMaskedCredentials('ws_visitor_paid');
    assert.equal(masked.openrouterConfigured, true);
    assert.equal(masked.tavilyConfigured, true);
    assert.equal(masked.llmConfigured, true);
    assert.equal(masked.byokStrictIsolation, true);
  } finally {
    credentialVault.clearCacheForTests('ws_visitor_empty');
    credentialVault.clearCacheForTests('ws_visitor_paid');
    if (prevStrict !== undefined) process.env.BYOK_STRICT_ISOLATION = prevStrict;
    else delete process.env.BYOK_STRICT_ISOLATION;
    if (prevMaster !== undefined) process.env.CREDENTIALS_MASTER_KEY = prevMaster;
    else delete process.env.CREDENTIALS_MASTER_KEY;
    if (prevHunter !== undefined) process.env.HUNTER_API_KEY = prevHunter;
    else delete process.env.HUNTER_API_KEY;
    if (prevTavily !== undefined) process.env.TAVILY_API_KEY = prevTavily;
    else delete process.env.TAVILY_API_KEY;
  }
});

test('3. Direct BYOK LLM Runner & GuildsAdapter execute OpenRouter/Gemini with workspace keys and return BLOCKED on missing/429 keys', async () => {
  const prevMode = process.env.LLM_RUNTIME_MODE;
  const prevStrict = process.env.BYOK_STRICT_ISOLATION;
  const prevEnabled = process.env.GUILDS_INTEGRATION_ENABLED;
  const originalFetch = globalThis.fetch;

  process.env.LLM_RUNTIME_MODE = 'direct_byok';
  process.env.BYOK_STRICT_ISOLATION = 'true';
  process.env.GUILDS_INTEGRATION_ENABLED = 'false';

  try {
    credentialVault.clearCacheForTests('ws_no_llm');
    credentialVault.clearCacheForTests('ws_or_ok');
    credentialVault.clearCacheForTests('ws_gem_ok');

    // Missing personal LLM key returns explicit BLOCKED
    const missing = await guildsAdapter.executeAgentTask({
      agentRole: 'gtm-scout',
      requestId: 'req_missing_key',
      workspaceId: 'ws_no_llm',
      prompt: 'Generate ICP JSON',
    });
    assert.equal(missing.status, 'BLOCKED');
    assert.match(missing.error || '', /No personal LLM API key configured/i);

    let simulate429 = false;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://openrouter.ai/api/v1/chat/completions')) {
        assert.match(String((init?.headers as any)?.Authorization || ''), /Bearer sk-or-test-key/);
        if (simulate429) {
          return new Response(JSON.stringify({ error: { message: '429 Rate limit exceeded' } }), { status: 429 });
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ targetIndustries: ['B2B SaaS'] }) } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ status: 'ok', provider: 'gemini' }) }] } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    credentialVault.saveCredentials('ws_or_ok', {
      llmProvider: 'openrouter',
      llmModel: 'openai/gpt-4o-mini',
      openrouterApiKey: 'sk-or-test-key-123',
    });
    const orRes = await guildsAdapter.executeAgentTask({
      agentRole: 'gtm-scout',
      requestId: 'req_or_ok',
      workspaceId: 'ws_or_ok',
      prompt: 'Return ICP JSON',
    });
    assert.equal(orRes.status, 'PASSED');
    assert.equal(orRes.modelUsed, 'openrouter/openai/gpt-4o-mini');
    assert.match(orRes.text || '', /B2B SaaS/);

    simulate429 = true;
    const quotaRes = await byokLlmRunner.executeAgentTask({
      agentRole: 'gtm-scout',
      requestId: 'req_or_429',
      workspaceId: 'ws_or_ok',
      prompt: 'Return ICP JSON',
    });
    assert.equal(quotaRes.status, 'BLOCKED');
    assert.match(quotaRes.error || '', /HTTP 429/);

    credentialVault.saveCredentials('ws_gem_ok', {
      llmProvider: 'gemini',
      llmModel: 'gemini-2.0-flash',
      geminiApiKey: 'AIzaSyTestGeminiKey123456',
    });
    const gemRes = await byokLlmRunner.executeAgentTask({
      agentRole: 'dossier-architect',
      requestId: 'req_gem_ok',
      workspaceId: 'ws_gem_ok',
      prompt: 'Verify evidence JSON',
    });
    assert.equal(gemRes.status, 'PASSED');
    assert.equal(gemRes.modelUsed, 'gemini/gemini-2.0-flash');
  } finally {
    globalThis.fetch = originalFetch;
    credentialVault.clearCacheForTests('ws_no_llm');
    credentialVault.clearCacheForTests('ws_or_ok');
    credentialVault.clearCacheForTests('ws_gem_ok');
    if (prevMode !== undefined) process.env.LLM_RUNTIME_MODE = prevMode;
    else delete process.env.LLM_RUNTIME_MODE;
    if (prevStrict !== undefined) process.env.BYOK_STRICT_ISOLATION = prevStrict;
    else delete process.env.BYOK_STRICT_ISOLATION;
    if (prevEnabled !== undefined) process.env.GUILDS_INTEGRATION_ENABLED = prevEnabled;
    else delete process.env.GUILDS_INTEGRATION_ENABLED;
  }
});

test('4. Root .gitignore protects keys/, env files, Guilds local state, and build artifacts', () => {
  const rootGitignore = path.resolve(process.cwd(), '../../.gitignore');
  assert.equal(fs.existsSync(rootGitignore), true, 'Root .gitignore must exist before pushing to GitHub');
  const content = fs.readFileSync(rootGitignore, 'utf8');
  for (const requiredPattern of ['keys/', '.env', 'apps/guilds/.state/', 'node_modules/', '.open-next/', '.wrangler/']) {
    assert.equal(content.includes(requiredPattern), true, `.gitignore missing rule for ${requiredPattern}`);
  }
});

test('5. PostgreSQL persistence roundtrip for gtm_users & encrypted workspace_credentials (survives cache wipe)', async () => {
  const connected = await db.initialize();
  if (!connected || !db.isReady()) {
    return;
  }

  const prevStrict = process.env.BYOK_STRICT_ISOLATION;
  const prevMaster = process.env.CREDENTIALS_MASTER_KEY;
  process.env.BYOK_STRICT_ISOLATION = 'true';
  process.env.CREDENTIALS_MASTER_KEY = 'master_key_db_roundtrip_test_32chars';

  const auth = new AuthService();
  const uniqueEmail = `verify_${Date.now()}@signalflow-test.local`;
  let createdWorkspaceId = '';

  try {
    const { user, token } = await auth.signup({
      email: uniqueEmail,
      password: 'Password!2026',
      displayName: 'Verify DB Founder',
    });
    createdWorkspaceId = user.workspaceId;
    assert.ok(token.length > 20);

    const loginRes = await auth.login({ email: uniqueEmail, password: 'Password!2026' });
    assert.equal(loginRes.user.workspaceId, createdWorkspaceId);

    await credentialVault.saveCredentialsAsync(createdWorkspaceId, {
      llmProvider: 'openrouter',
      llmModel: 'openai/gpt-4o-mini',
      openrouterApiKey: 'sk-or-persisted-db-check-999',
      hunterApiKey: 'hunter-persisted-db-check-999',
    });

    // Simulate process restart by wiping RAM cache completely
    credentialVault.clearCacheForTests(createdWorkspaceId);
    assert.equal(credentialVault.getCredentials(createdWorkspaceId).openrouterApiKey, '');

    // Hydrate from PostgreSQL workspace_credentials & verify decrypted keys match
    await credentialVault.hydrateWorkspace(createdWorkspaceId);
    const hydrated = credentialVault.getCredentials(createdWorkspaceId);
    assert.equal(hydrated.openrouterApiKey, 'sk-or-persisted-db-check-999');
    assert.equal(hydrated.hunterApiKey, 'hunter-persisted-db-check-999');
    assert.equal(hydrated.llmProvider, 'openrouter');
  } finally {
    credentialVault.clearCacheForTests(createdWorkspaceId);
    if (createdWorkspaceId) {
      await db.query(`DELETE FROM workspace_credentials WHERE workspace_id = $1;`, [createdWorkspaceId]).catch(() => { });
      await db.query(`DELETE FROM gtm_users WHERE workspace_id = $1;`, [createdWorkspaceId]).catch(() => { });
      await db.query(`DELETE FROM workspaces WHERE id = $1;`, [createdWorkspaceId]).catch(() => { });
    }
    if (prevStrict !== undefined) process.env.BYOK_STRICT_ISOLATION = prevStrict;
    else delete process.env.BYOK_STRICT_ISOLATION;
    if (prevMaster !== undefined) process.env.CREDENTIALS_MASTER_KEY = prevMaster;
    else delete process.env.CREDENTIALS_MASTER_KEY;
  }
});

test('6. Local BYOK routes through Guilds when enabled, while strict multi-user cloud mode runs isolated direct BYOK', async () => {
  const prevMode = process.env.LLM_RUNTIME_MODE;
  const prevStrict = process.env.BYOK_STRICT_ISOLATION;
  const prevAuth = process.env.AUTH_MODE;
  const prevEnabled = process.env.GUILDS_INTEGRATION_ENABLED;
  const originalFetch = globalThis.fetch;

  process.env.LLM_RUNTIME_MODE = 'auto';
  process.env.BYOK_STRICT_ISOLATION = 'false';
  process.env.AUTH_MODE = 'optional-local';
  process.env.GUILDS_INTEGRATION_ENABLED = 'true';

  try {
    credentialVault.clearCacheForTests('ws_auto_default');
    credentialVault.clearCacheForTests('ws_auto_gemini');

    // Local workspace defaults and saved BYOK keys both route through Guilds (where keys sync directly)
    assert.equal(guildsAdapter.shouldUseDirectByok('ws_auto_default'), false);

    credentialVault.saveCredentials('ws_auto_gemini', {
      llmProvider: 'gemini',
      llmModel: 'gemini-2.0-flash',
      geminiApiKey: 'AIzaSyOverrideGuildsKey12345',
    });
    assert.equal(guildsAdapter.shouldUseDirectByok('ws_auto_gemini'), false);

    // Strict multi-user SaaS isolation routes per-user Gemini BYOK key directly without overwriting shared Guilds org_home
    process.env.AUTH_MODE = 'required';
    process.env.BYOK_STRICT_ISOLATION = 'true';
    assert.equal(guildsAdapter.shouldUseDirectByok('ws_auto_gemini'), true);

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      assert.match(url, /generativelanguage\.googleapis\.com/);
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ status: 'gemini_used' }) }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const exec = await guildsAdapter.executeAgentTask({
      agentRole: 'firmographic-analyst',
      requestId: 'req_gemini_override',
      workspaceId: 'ws_auto_gemini',
      prompt: 'Analyze company JSON',
    });
    assert.equal(exec.status, 'PASSED');
    assert.equal(exec.modelUsed, 'gemini/gemini-2.0-flash');
    assert.match(exec.text || '', /gemini_used/);
  } finally {
    globalThis.fetch = originalFetch;
    credentialVault.clearCacheForTests('ws_auto_default');
    credentialVault.clearCacheForTests('ws_auto_gemini');
    if (prevMode !== undefined) process.env.LLM_RUNTIME_MODE = prevMode;
    else delete process.env.LLM_RUNTIME_MODE;
    if (prevStrict !== undefined) process.env.BYOK_STRICT_ISOLATION = prevStrict;
    else delete process.env.BYOK_STRICT_ISOLATION;
    if (prevAuth !== undefined) process.env.AUTH_MODE = prevAuth;
    else delete process.env.AUTH_MODE;
    if (prevEnabled !== undefined) process.env.GUILDS_INTEGRATION_ENABLED = prevEnabled;
    else delete process.env.GUILDS_INTEGRATION_ENABLED;
  }
});

test('7. inspectGuildsReadiness short-circuits without network calls when disabled and protects default workspace under AUTH_MODE=required', async () => {
  const prevAuth = process.env.AUTH_MODE;
  const prevSecret = process.env.AUTH_JWT_SECRET;
  const prevStrict = process.env.BYOK_STRICT_ISOLATION;
  const prevMode = process.env.LLM_RUNTIME_MODE;
  const prevEnabled = process.env.GUILDS_INTEGRATION_ENABLED;
  const originalFetch = globalThis.fetch;

  process.env.AUTH_MODE = 'required';
  process.env.AUTH_JWT_SECRET = 'test_secret_guilds_readiness_guard_12345';
  process.env.BYOK_STRICT_ISOLATION = 'true';
  process.env.LLM_RUNTIME_MODE = 'direct_byok';
  process.env.GUILDS_INTEGRATION_ENABLED = 'false';

  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('Unexpected fetch call when Guilds integration is disabled');
  }) as typeof fetch;

  const app = Fastify();
  await registerGtmRoutes(app);

  try {
    const snapshot = await guildsAdapter.inspectGuildsReadiness();
    assert.equal(snapshot.remoteEnabled, false);
    assert.equal(snapshot.reachable, false);
    assert.equal(fetchCalls, 0);

    credentialVault.saveCredentials('default', {
      llmProvider: 'openrouter',
      openrouterApiKey: 'sk-default-owner-secret',
    });

    const res = await app.inject({
      method: 'GET',
      url: '/v1/agents/guilds-readiness',
    });
    assert.equal(res.statusCode, 200);
    const json = res.json();
    assert.equal(json.authenticated, false);
    assert.equal(json.directByokActive, true);
    assert.equal(json.canExecuteLlm, false);
    assert.equal(json.baseUrl, null);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    credentialVault.clearCacheForTests('default');
    await app.close();
    if (prevAuth !== undefined) process.env.AUTH_MODE = prevAuth;
    else delete process.env.AUTH_MODE;
    if (prevSecret !== undefined) process.env.AUTH_JWT_SECRET = prevSecret;
    else delete process.env.AUTH_JWT_SECRET;
    if (prevStrict !== undefined) process.env.BYOK_STRICT_ISOLATION = prevStrict;
    else delete process.env.BYOK_STRICT_ISOLATION;
    if (prevMode !== undefined) process.env.LLM_RUNTIME_MODE = prevMode;
    else delete process.env.LLM_RUNTIME_MODE;
    if (prevEnabled !== undefined) process.env.GUILDS_INTEGRATION_ENABLED = prevEnabled;
    else delete process.env.GUILDS_INTEGRATION_ENABLED;
  }
});

test('8. POST /v1/credentials validates LLM keys in direct_byok mode and rejects HTTP 401 with 422 INVALID_BYOK_LLM_KEY', async () => {
  const prevAuth = process.env.AUTH_MODE;
  const prevSecret = process.env.AUTH_JWT_SECRET;
  const prevStrict = process.env.BYOK_STRICT_ISOLATION;
  const prevMode = process.env.LLM_RUNTIME_MODE;
  const prevEnabled = process.env.GUILDS_INTEGRATION_ENABLED;
  const originalFetch = globalThis.fetch;

  process.env.AUTH_MODE = 'required';
  process.env.AUTH_JWT_SECRET = 'test_secret_direct_byok_key_check_12345';
  process.env.BYOK_STRICT_ISOLATION = 'true';
  process.env.LLM_RUNTIME_MODE = 'direct_byok';
  process.env.GUILDS_INTEGRATION_ENABLED = 'false';

  const auth = new AuthService();
  const ws = 'ws_direct_byok_validation';
  const token = auth.signSessionToken({
    userId: 'usr_byok_val',
    email: 'val@example.com',
    displayName: 'Validator',
    workspaceId: ws,
    role: 'OWNER',
  });

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://openrouter.ai/api/v1/auth/key')) {
      const authHeader = String((init?.headers as any)?.Authorization || '');
      if (authHeader.includes('sk-or-bad')) {
        return new Response(JSON.stringify({ error: { message: 'Invalid key' } }), { status: 401 });
      }
      return new Response(JSON.stringify({ data: { label: 'valid' } }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  const app = Fastify();
  await registerEnrichmentRoutes(app);

  try {
    await credentialVault.clearAllWorkspaceKeysAsync(ws);

    const badRes = await app.inject({
      method: 'POST',
      url: '/v1/credentials',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        llmProvider: 'openrouter',
        llmModel: 'openai/gpt-4o-mini',
        openrouterApiKey: 'sk-or-bad-key-1234',
        tavilyApiKey: 'tvly-valid-key',
        apolloApiKey: 'aplo-valid-key',
      },
    });
    assert.equal(badRes.statusCode, 422);
    assert.equal(badRes.json().code, 'INVALID_BYOK_LLM_KEY');
    assert.equal(credentialVault.getCredentials(ws).openrouterApiKey, '');

    const goodRes = await app.inject({
      method: 'POST',
      url: '/v1/credentials',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        llmProvider: 'openrouter',
        llmModel: 'openai/gpt-4o-mini',
        openrouterApiKey: 'sk-or-good-key-1234',
        tavilyApiKey: 'tvly-valid-key',
        apolloApiKey: 'aplo-valid-key',
      },
    });
    assert.equal(goodRes.statusCode, 200);
    const json = goodRes.json();
    assert.equal(json.credentials.executionReady, true);
    assert.equal(json.credentials.directByokActive, true);
  } finally {
    globalThis.fetch = originalFetch;
    await db.query(`DELETE FROM workspace_credentials WHERE workspace_id = $1;`, [ws]).catch(() => { });
    credentialVault.clearCacheForTests(ws);
    await app.close();
    if (prevAuth !== undefined) process.env.AUTH_MODE = prevAuth;
    else delete process.env.AUTH_MODE;
    if (prevSecret !== undefined) process.env.AUTH_JWT_SECRET = prevSecret;
    else delete process.env.AUTH_JWT_SECRET;
    if (prevStrict !== undefined) process.env.BYOK_STRICT_ISOLATION = prevStrict;
    else delete process.env.BYOK_STRICT_ISOLATION;
    if (prevMode !== undefined) process.env.LLM_RUNTIME_MODE = prevMode;
    else delete process.env.LLM_RUNTIME_MODE;
    if (prevEnabled !== undefined) process.env.GUILDS_INTEGRATION_ENABLED = prevEnabled;
    else delete process.env.GUILDS_INTEGRATION_ENABLED;
  }
});

test('9. Auth login endpoint throttles brute-force attempts per x-forwarded-for IP', async () => {
  const prevAuth = process.env.AUTH_MODE;
  const prevSecret = process.env.AUTH_JWT_SECRET;
  process.env.AUTH_MODE = 'required';
  process.env.AUTH_JWT_SECRET = 'test_secret_rate_limit_123456';
  clearRateLimitBucketsForTest();

  const app = Fastify();
  await registerGtmRoutes(app);

  try {
    for (let i = 0; i < 20; i++) {
      const attempt = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: { 'x-forwarded-for': '203.0.113.42' },
        payload: { email: 'nonexistent@example.com', password: 'wrongpassword' },
      });
      assert.equal(attempt.statusCode, 401);
    }

    const blocked = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { 'x-forwarded-for': '203.0.113.42' },
      payload: { email: 'nonexistent@example.com', password: 'wrongpassword' },
    });
    assert.equal(blocked.statusCode, 429);
    assert.ok(blocked.headers['retry-after']);

    // Different client IP behind Cloudflare proxy remains unaffected
    const otherUser = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { 'x-forwarded-for': '198.51.100.77' },
      payload: { email: 'nonexistent@example.com', password: 'wrongpassword' },
    });
    assert.equal(otherUser.statusCode, 401);
  } finally {
    clearRateLimitBucketsForTest();
    await app.close();
    if (prevAuth !== undefined) process.env.AUTH_MODE = prevAuth;
    else delete process.env.AUTH_MODE;
    if (prevSecret !== undefined) process.env.AUTH_JWT_SECRET = prevSecret;
    else delete process.env.AUTH_JWT_SECRET;
  }
});

test('10. Monitoring due schedules filter strictly by workspaceId in tenant mode', async () => {
  const prevAuth = process.env.AUTH_MODE;
  const prevSecret = process.env.AUTH_JWT_SECRET;
  process.env.AUTH_MODE = 'required';
  process.env.AUTH_JWT_SECRET = 'test_secret_monitoring_isolation_12345';

  const originalGetDue = monitoringRepository.getDueSchedules.bind(monitoringRepository);
  const seenWorkspaceArgs: Array<string | undefined> = [];
  (monitoringRepository as any).getDueSchedules = async (workspaceId?: string) => {
    seenWorkspaceArgs.push(workspaceId);
    return [];
  };

  const auth = new AuthService();
  const token = auth.signSessionToken({
    userId: 'usr_mon_a',
    email: 'mona@example.com',
    displayName: 'MonA',
    workspaceId: 'ws_tenant_a',
    role: 'OWNER',
  });

  const app = Fastify();
  await registerGtmRoutes(app);

  try {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/monitoring/run-now',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(seenWorkspaceArgs[0], 'ws_tenant_a');
  } finally {
    (monitoringRepository as any).getDueSchedules = originalGetDue;
    await app.close();
    if (prevAuth !== undefined) process.env.AUTH_MODE = prevAuth;
    else delete process.env.AUTH_MODE;
    if (prevSecret !== undefined) process.env.AUTH_JWT_SECRET = prevSecret;
    else delete process.env.AUTH_JWT_SECRET;
  }
});
