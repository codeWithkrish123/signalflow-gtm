import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isPrivateOrReservedIp,
  isSafeHttpUrlSync,
  assertSafePublicUrl,
  safeFetch,
} from '../services/safeFetch.js';
import { EvidenceValidator } from '../services/evidenceValidator.js';
import { parseWorkspaceId, normalizeAndValidateDomain } from '../utils/validation.js';
import { extractJsonObject } from '../utils/jsonExtract.js';

test('SSRF protection blocks loopback, RFC1918, CGNAT, link-local, IPv6 ULA, internal DNS, and unsafe ports/schemes', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.24.1.9'), true);
  assert.equal(isPrivateOrReservedIp('172.20.5.5'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
  assert.equal(isPrivateOrReservedIp('100.64.0.12'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('64:ff9b::7f00:1'), true);
  assert.equal(isPrivateOrReservedIp('64:ff9b::d818:3901'), false);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

  assert.equal(isSafeHttpUrlSync('http://localhost:4001/v1/db/status'), false);
  assert.equal(isSafeHttpUrlSync('http://host.docker.internal:8080/api/guilds'), false);
  assert.equal(isSafeHttpUrlSync('http://100.64.0.1/internal'), false);
  assert.equal(isSafeHttpUrlSync('https://user:pass@stripe.com'), false);
  assert.equal(isSafeHttpUrlSync('https://stripe.com:5433/db'), false);
  assert.equal(isSafeHttpUrlSync('file:///etc/passwd'), false);
  assert.equal(isSafeHttpUrlSync('https://stripe.com/docs'), true);

  assert.equal(EvidenceValidator.isSafeUrl('http://172.18.0.5/admin').safe, false);
  assert.equal(EvidenceValidator.isSafeUrl('http://[::ffff:127.0.0.1]/').safe, false);
});

test('safeFetch blocks redirects pointing to private/metadata IPs', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    return new Response('', {
      status: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data/' },
    });
  }) as typeof fetch;

  try {
    await assert.rejects(
      () => safeFetch('https://1.1.1.1/redirect-test'),
      /SSRF protection blocked/i
    );
    await assert.rejects(
      () => assertSafePublicUrl('http://[::ffff:169.254.169.254]/'),
      /SSRF protection blocked/i
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Input validation sanitizes workspaceId and domain strictly', () => {
  assert.equal(parseWorkspaceId(undefined), 'default');
  assert.equal(parseWorkspaceId('ws_prod-01'), 'ws_prod-01');
  assert.throws(() => parseWorkspaceId('../etc/passwd'), /Invalid workspaceId/);
  assert.throws(() => parseWorkspaceId('bad space'), /Invalid workspaceId/);

  assert.equal(normalizeAndValidateDomain('HTTPS://www.Stripe.com/pricing?a=1'), 'stripe.com');
  assert.throws(() => normalizeAndValidateDomain('localhost'), /Invalid domain/);
});

test('connection.ts contains zero hardcoded PostgreSQL credentials', () => {
  const connPath = path.resolve(process.cwd(), 'src/db/connection.ts');
  const src = fs.readFileSync(connPath, 'utf8');
  assert.equal(src.includes('NEON_FALLBACK_URL'), false);
  assert.equal(src.includes('npg_'), false);
  assert.equal(src.includes('17cabe74'), false);
});

test('extractJsonObject parses fenced and wrapped LLM JSON responses', () => {
  const fenced = 'Here is the result:\n```json\n{"ok":true,"items":["a"]}\n```';
  assert.deepEqual(extractJsonObject(fenced), { ok: true, items: ['a'] });
});
