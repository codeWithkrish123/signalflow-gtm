import dns from 'node:dns/promises';
import net from 'node:net';

export interface SafeFetchOptions {
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
}

export interface SafeFetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  finalUrl: string;
  headers: Headers;
  text: string;
  truncated: boolean;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'host.docker.internal',
  'gateway.docker.internal',
]);

const ALLOWED_PORTS = new Set(['', '80', '443']);

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function inCidr4(ip: string, network: string, maskBits: number): boolean {
  const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(network) & mask);
}

export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = ipRaw.trim().toLowerCase().split('%')[0];
  const ipType = net.isIP(ip);

  if (ipType === 4) {
    return (
      inCidr4(ip, '0.0.0.0', 8) || // Current network
      inCidr4(ip, '10.0.0.0', 8) || // RFC1918
      inCidr4(ip, '100.64.0.0', 10) || // CGNAT RFC6598
      inCidr4(ip, '127.0.0.0', 8) || // Loopback
      inCidr4(ip, '169.254.0.0', 16) || // Link-local & cloud metadata
      inCidr4(ip, '172.16.0.0', 12) || // RFC1918
      inCidr4(ip, '192.0.0.0', 24) || // IETF protocol assignments
      inCidr4(ip, '192.0.2.0', 24) || // TEST-NET-1
      inCidr4(ip, '192.88.99.0', 24) || // 6to4 relay
      inCidr4(ip, '192.168.0.0', 16) || // RFC1918
      inCidr4(ip, '198.18.0.0', 15) || // Benchmark
      inCidr4(ip, '198.51.100.0', 24) || // TEST-NET-2
      inCidr4(ip, '203.0.113.0', 24) || // TEST-NET-3
      inCidr4(ip, '224.0.0.0', 4) || // Multicast
      inCidr4(ip, '240.0.0.0', 4) // Reserved / Broadcast
    );
  }

  if (ipType === 6) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 in dotted form ::ffff:127.0.0.1
    if (ip.startsWith('::ffff:')) {
      const rest = ip.slice(7);
      if (net.isIP(rest) === 4) {
        return isPrivateOrReservedIp(rest);
      }
      const hexParts = rest.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIp(v4);
        }
      }
    }
    const firstHextet = ip.split(':')[0] || '0';
    const firstVal = parseInt(firstHextet, 16);
    if (!Number.isNaN(firstVal)) {
      if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 Unique local
      if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-local
      if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 Multicast
    }
    // NAT64 64:ff9b::/96 (check embedded IPv4 in last 32 bits instead of blocking public NAT64 destinations)
    if (ip.startsWith('64:ff9b:')) {
      const colonIdx = ip.lastIndexOf('::');
      const tail = colonIdx !== -1 ? ip.slice(colonIdx + 2) : ip.replace(/^64:ff9b:/, '');
      if (net.isIP(tail) === 4) {
        return isPrivateOrReservedIp(tail);
      }
      const hexParts = tail.split(':').filter(Boolean);
      if (hexParts.length >= 2) {
        const hi = parseInt(hexParts[hexParts.length - 2], 16);
        const lo = parseInt(hexParts[hexParts.length - 1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIp(v4);
        }
      }
      return true;
    }
    if (ip.startsWith('100::')) return true; // Discard-only block RFC 6666
    return false;
  }

  return true;
}

export function isSafeHttpUrlSync(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!ALLOWED_PORTS.has(parsed.port)) return false;

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (
      BLOCKED_HOSTNAMES.has(host) ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.arpa')
    ) {
      return false;
    }

    if (net.isIP(host) !== 0) {
      return !isPrivateOrReservedIp(host);
    }

    return true;
  } catch {
    return false;
  }
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  if (!isSafeHttpUrlSync(rawUrl)) {
    throw new Error(`SSRF protection blocked unsafe URL: ${rawUrl}`);
  }

  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error(`SSRF protection blocked private IP target: ${host}`);
    }
    return parsed;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(host, { all: true, verbatim: true });
  } catch (err: any) {
    throw new Error(`DNS resolution failed for ${host}: ${err?.message || 'unknown error'}`);
  }

  if (!resolved || resolved.length === 0) {
    throw new Error(`DNS resolution returned no addresses for ${host}`);
  }

  for (const record of resolved) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error(`SSRF protection blocked private/reserved DNS target (${host} -> ${record.address})`);
    }
  }

  return parsed;
}

async function readTextWithLimit(res: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      return { text: Buffer.from(text, 'utf8').subarray(0, maxBytes).toString('utf8'), truncated: true };
    }
    return { text, truncated: false };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return { text: merged.toString('utf8'), truncated };
}

export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResponse> {
  const timeoutMs = options.timeoutMs ?? 6000;
  const maxRedirects = options.maxRedirects ?? 3;
  const maxBytes = options.maxBytes ?? 512 * 1024;
  const method = options.method ?? 'GET';

  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafePublicUrl(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await fetch(currentUrl, {
        method,
        headers: options.headers,
        body: method === 'POST' ? options.body : undefined,
        signal: controller.signal,
        redirect: 'manual',
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error(`HTTP ${res.status} redirect missing Location header from ${currentUrl}`);
      }
      if (hop === maxRedirects) {
        throw new Error(`Too many redirects (${maxRedirects}) fetching ${rawUrl}`);
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    const { text, truncated } = await readTextWithLimit(res, maxBytes);
    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      finalUrl: currentUrl,
      headers: res.headers,
      text,
      truncated,
    };
  }

  throw new Error(`Redirect loop exceeded limit for ${rawUrl}`);
}
