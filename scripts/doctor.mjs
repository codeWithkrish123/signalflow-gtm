#!/usr/bin/env node
/**
 * SignalFlow GTM — Environment & Deployment Preflight Doctor
 * Checks required config, build artifacts, PostgreSQL connectivity, and LLM runtime mode
 * cleanly without exposing any secret values.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function loadEnvMap() {
  const result = { ...process.env };
  const candidates = [
    path.join(rootDir, 'keys', 'app.env'),
    path.join(rootDir, '.env'),
    path.join(rootDir, 'apps', 'backend', '.env'),
  ];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim();
      if (!(k in result)) {
        result[k] = v;
      }
    }
  }
  return result;
}

const env = loadEnvMap();
const checks = [];

const check = (name, ok, detail) => {
  checks.push({ name, ok, detail });
  const badge = ok ? '[PASS]' : '[WARN]';
  console.log(`${badge} ${name}: ${detail}`);
};

console.log('=== SignalFlow GTM Preflight Check ===');

// 1. Secret safety check
const gitignorePath = path.join(rootDir, '.gitignore');
const hasGitignore = fs.existsSync(gitignorePath) && fs.readFileSync(gitignorePath, 'utf8').includes('keys/');
check('.gitignore secret guard', hasGitignore, hasGitignore ? 'Root .gitignore excludes keys/ & .env*' : 'Missing keys/ rule in .gitignore');

// 2. Build artifacts
const sharedDist = path.join(rootDir, 'packages', 'shared', 'dist', 'index.js');
check('@signalflow/shared build', fs.existsSync(sharedDist), fs.existsSync(sharedDist) ? 'Built' : 'Run: npm run build --workspace=@signalflow/shared');

const backendDist = path.join(rootDir, 'apps', 'backend', 'dist', 'index.js');
check('@signalflow/backend build', fs.existsSync(backendDist), fs.existsSync(backendDist) ? 'Built' : 'Run: npm run build --workspace=@signalflow/backend');

const webBuildId = path.join(rootDir, 'apps', 'web', '.next', 'BUILD_ID');
check('@signalflow/web prod build', fs.existsSync(webBuildId), fs.existsSync(webBuildId) ? 'Built (.next/BUILD_ID present)' : 'Run: npm run build --workspace=@signalflow/web');

const cfWrangler = path.join(rootDir, 'apps', 'web', 'wrangler.toml');
const cfOpenNext = path.join(rootDir, 'apps', 'web', 'open-next.config.ts');
check('Cloudflare Workers config', fs.existsSync(cfWrangler) && fs.existsSync(cfOpenNext), fs.existsSync(cfWrangler) && fs.existsSync(cfOpenNext) ? 'wrangler.toml + open-next.config.ts ready' : 'Configure apps/web/wrangler.toml and open-next.config.ts');

// 3. Database URL configured
const hasDbUrl = Boolean(env.DATABASE_URL || env.POSTGRES_URL || env.NEON_DATABASE_URL);
check('Database URL configured', hasDbUrl, hasDbUrl ? 'Configured (PostgreSQL / Neon)' : 'Set DATABASE_URL or NEON_DATABASE_URL');

// 4. Runtime & BYOK isolation mode
const authMode = env.AUTH_MODE || 'optional-local';
const strictByok = String(env.BYOK_STRICT_ISOLATION || 'false').toLowerCase() === 'true';
const runtimeMode = env.LLM_RUNTIME_MODE || 'auto';
const guildsEnabled = String(env.GUILDS_INTEGRATION_ENABLED || 'false').toLowerCase() === 'true';
check('Auth & BYOK Isolation', true, `AUTH_MODE=${authMode}, BYOK_STRICT_ISOLATION=${strictByok}, LLM_RUNTIME_MODE=${runtimeMode}`);

if (authMode === 'required' || env.NODE_ENV === 'production') {
  const hasJwtSecret = (env.AUTH_JWT_SECRET || '').length >= 24;
  const hasMasterKey = (env.CREDENTIALS_MASTER_KEY || '').length >= 24;
  const hasCorsOrigins = Boolean((env.ALLOWED_ORIGINS || '').trim());
  check('Production JWT Secret', hasJwtSecret, hasJwtSecret ? 'Configured (24+ chars)' : 'Set AUTH_JWT_SECRET (32+ chars)');
  check('BYOK Encryption Master Key', hasMasterKey, hasMasterKey ? 'Configured (24+ chars)' : 'Set CREDENTIALS_MASTER_KEY (32+ chars)');
  check('Production CORS Origins', hasCorsOrigins, hasCorsOrigins ? env.ALLOWED_ORIGINS : 'Set ALLOWED_ORIGINS (comma-separated frontend URLs)');
  if (guildsEnabled) {
    const hasMcpToken = (env.GUILDS_MCP_AUTH_TOKEN || '').trim().length >= 12;
    check('Production MCP Auth Token', hasMcpToken, hasMcpToken ? 'Configured' : 'Set GUILDS_MCP_AUTH_TOKEN for remote MCP/Guilds access');
  }
}

// 5. Optional Live Backend Probe (never fatal if offline before boot)
const backendPort = env.PORT || '4001';
try {
  const res = await fetch(`http://127.0.0.1:${backendPort}/v1/db/status`);
  if (res.ok) {
    const dbStatus = await res.json();
    check(`Backend & DB Live (${backendPort})`, Boolean(dbStatus.isConnected), dbStatus.isConnected ? 'Backend online & PostgreSQL connected' : `Backend up, DB disconnected: ${dbStatus.lastError}`);
  } else {
    check(`Backend (${backendPort})`, false, `HTTP ${res.status}`);
  }
} catch {
  check(`Backend (${backendPort})`, false, 'Not running yet (start with npm run dev --workspace=@signalflow/backend)');
}

// 6. Optional Live Guilds Orchestrator Probe
if (guildsEnabled) {
  const guildsBase = (env.GUILDS_BASE_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  const orgId = env.GUILDS_ORG_ID || 'org_home';
  const guildsHeaders = {
    'X-Guilds-User': env.GUILDS_USER_ID || 'user_operator',
    'X-Guilds-Org': orgId,
  };
  try {
    const [gRes, mRes] = await Promise.all([
      fetch(`${guildsBase}/api/guilds`, { headers: guildsHeaders, signal: AbortSignal.timeout(3000) }),
      fetch(`${guildsBase}/api/orgs/${encodeURIComponent(orgId)}/models`, { headers: guildsHeaders, signal: AbortSignal.timeout(3000) }),
    ]);
    if (gRes.ok && mRes.ok) {
      const mData = await mRes.json();
      const connectedProviders = (mData.providers || []).filter((p) => p.connected).map((p) => p.id);
      check('Guilds Orchestrator Live', true, `${guildsBase} online; providers connected: ${connectedProviders.join(', ') || 'none yet (sync via BYOK Settings)'}`);
    } else {
      check('Guilds Orchestrator Live', false, `${guildsBase} responded HTTP ${gRes.status}/${mRes.status}`);
    }
  } catch {
    check('Guilds Orchestrator Live', false, `${guildsBase} unreachable`);
  }
}
