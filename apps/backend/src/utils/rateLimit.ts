import { FastifyReply, FastifyRequest } from 'fastify';
import { authService } from '../services/authService.js';

interface RateLimitBucket {
  timestamps: number[];
}

const buckets = new Map<string, RateLimitBucket>();
const MAX_TRACKED_KEYS = 5000;

export function extractClientIp(req: FastifyRequest): string {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) {
    return cfIp.trim();
  }
  const forwarded = req.headers['x-forwarded-for'];
  const firstForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof firstForwarded === 'string' && firstForwarded.trim()) {
    return firstForwarded.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.ip || 'unknown';
}

export function checkSlidingWindowLimit(
  bucketKey: string,
  maxPerWindow: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const existing = buckets.get(bucketKey);
  const recent = existing ? existing.timestamps.filter((t) => now - t < windowMs) : [];

  if (recent.length >= maxPerWindow) {
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    buckets.set(bucketKey, { timestamps: recent });
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  if (buckets.size >= MAX_TRACKED_KEYS && !buckets.has(bucketKey)) {
    // Evict oldest insertion to keep memory bounded under high-cardinality traffic
    const firstKey = buckets.keys().next().value;
    if (firstKey !== undefined) {
      buckets.delete(firstKey);
    }
  }
  buckets.set(bucketKey, { timestamps: recent });
  return { allowed: true, retryAfterSec: 0 };
}

export function enforceRateLimit(
  bucketKey: string,
  reply: FastifyReply,
  options: {
    enabled: boolean;
    maxPerWindow: number;
    windowMs: number;
    errorTitle: string;
    message: string;
  }
): boolean {
  if (!options.enabled) return true;
  const result = checkSlidingWindowLimit(bucketKey, options.maxPerWindow, options.windowMs);
  if (result.allowed) return true;

  reply.header('Retry-After', String(result.retryAfterSec));
  reply.status(429).send({
    error: options.errorTitle,
    message: options.message,
    retryAfterSec: result.retryAfterSec,
  });
  return false;
}

export function enforceHeavyWorkspaceLimit(
  workspaceId: string,
  reply: FastifyReply,
  maxPerWindow = 12,
  windowMs = 120_000
): boolean {
  return enforceRateLimit(`ws:${workspaceId}:heavy`, reply, {
    enabled: authService.isAuthRequired(),
    maxPerWindow,
    windowMs,
    errorTitle: 'Workspace rate limit reached',
    message: `Please wait a moment before running more heavy discovery tasks (limit: ${maxPerWindow} runs per 2 minutes).`,
  });
}

export function enforceAuthIpLimit(
  req: FastifyRequest,
  reply: FastifyReply,
  action: 'login' | 'signup',
  maxPerWindow = 20,
  windowMs = 60_000
): boolean {
  const ip = extractClientIp(req);
  return enforceRateLimit(`auth:${action}:${ip}`, reply, {
    enabled: authService.isAuthRequired() || process.env.NODE_ENV === 'production',
    maxPerWindow,
    windowMs,
    errorTitle: 'Too many authentication attempts',
    message: 'Please wait a moment before trying again.',
  });
}

export function clearRateLimitBucketsForTest(): void {
  buckets.clear();
}
