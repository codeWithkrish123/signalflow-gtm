import { z, ZodError } from 'zod';

export const EVIDENCE_CATEGORIES = [
  'HIRING',
  'FUNDING',
  'LEADERSHIP_CHANGE',
  'TECH_CHANGE',
  'PRODUCT_LAUNCH',
  'EXPANSION',
  'CHALLENGE_OR_PAIN',
  'PARTNERSHIP',
  'GENERAL_NEWS',
] as const;

export type EvidenceCategoryValue = (typeof EVIDENCE_CATEGORIES)[number];

/** Converts LLM object or primitive item into a trimmed string. */
export function coerceStringValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const candidate =
      obj.claim ??
      obj.name ??
      obj.title ??
      obj.role ??
      obj.pain ??
      obj.description ??
      obj.summary ??
      obj.detail ??
      obj.reason ??
      obj.message ??
      obj.note ??
      obj.issue ??
      obj.text ??
      obj.value ??
      obj.label;
    if (candidate !== undefined && candidate !== null) {
      return String(candidate).trim();
    }
  }
  return '';
}

/** Preprocesses null / placeholder strings ("null", "N/A", "") to undefined for optional text fields. */
export function coerceOptionalString(val: unknown): string | undefined {
  const s = coerceStringValue(val);
  if (!s || /^(null|undefined|n\/?a|none|unknown)$/i.test(s)) {
    return undefined;
  }
  return s;
}

export const OptionalLlmStringSchema = z.preprocess(coerceOptionalString, z.string().min(1).optional());

/** Coerces strings, single values, or object arrays into a clean non-empty string array. */
export function coerceStringArray(val: unknown): string[] {
  if (val === null || val === undefined) return [];
  const items = Array.isArray(val) ? val : typeof val === 'string' ? [val] : [];
  return items
    .map((item) => coerceStringValue(item))
    .filter((item) => item.length > 0 && !/^(null|undefined|n\/?a|none)$/i.test(item));
}

export function llmStringArraySchema(minItems = 0) {
  const base = z.array(z.string().min(1));
  return z.preprocess(coerceStringArray, minItems > 0 ? base.min(minItems) : base.default([]));
}

function parseNumericConfidence(val: unknown): number | undefined {
  if (val === null || val === undefined) return undefined;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/%/g, '').trim();
    if (!cleaned) return undefined;
    const parsed = Number.parseFloat(cleaned);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * Normalizes confidence values that LLMs return on either 0..1 or 0..100 scales
 * (including percentage strings like "92%") down to [0, 1].
 */
export function unitConfidenceSchema(defaultVal = 0.9) {
  return z.preprocess(
    (val) => {
      const num = parseNumericConfidence(val);
      if (num === undefined) return undefined;
      const scaled = num > 1 && num <= 100 ? num / 100 : num > 100 ? 1 : num;
      return Math.min(1, Math.max(0, Number(scaled.toFixed(4))));
    },
    z.number().min(0).max(1).default(defaultVal)
  );
}

/**
 * Normalizes confidence scores to [0, 100], upscaling decimal values (e.g. 0.88 -> 88).
 */
export function percentScoreSchema(defaultVal = 80) {
  return z.preprocess(
    (val) => {
      const num = parseNumericConfidence(val);
      if (num === undefined) return undefined;
      const scaled = num > 0 && num < 1 ? num * 100 : num;
      return Math.min(100, Math.max(0, Math.round(scaled)));
    },
    z.number().min(0).max(100).default(defaultVal)
  );
}

/** Normalizes enum strings with case-insensitive matching and fallback. */
export function normalizeEvidenceCategory(val: unknown): EvidenceCategoryValue {
  const norm = coerceStringValue(val)
    .toUpperCase()
    .replace(/[\s-]+/g, '_');

  if ((EVIDENCE_CATEGORIES as readonly string[]).includes(norm)) {
    return norm as EvidenceCategoryValue;
  }
  if (/PRODUCT|FEATURE|RELEASE|OFFERING|PLATFORM|CAPABILITY/.test(norm)) return 'PRODUCT_LAUNCH';
  if (/TECH|STACK|INTEGRATION|SDK|API|INFRA/.test(norm)) return 'TECH_CHANGE';
  if (/HIR|JOB|CAREER|ROLE|RECRUIT|TALENT/.test(norm)) return 'HIRING';
  if (/FUND|RAIS|SERIES|VENTURE|INVEST|CAPITAL/.test(norm)) return 'FUNDING';
  if (/LEAD|EXEC|CEO|CTO|FOUNDER|APPOINT/.test(norm)) return 'LEADERSHIP_CHANGE';
  if (/EXPAN|GROWTH|OPEN|LAUNCH_MARKET|REGION/.test(norm)) return 'EXPANSION';
  if (/PAIN|CHALLENG|PROBLEM|RISK|ISSUE/.test(norm)) return 'CHALLENGE_OR_PAIN';
  if (/PARTNER|ALLIANCE|COLLAB/.test(norm)) return 'PARTNERSHIP';
  return 'GENERAL_NEWS';
}

export const NormalizedEvidenceCategorySchema = z.preprocess(
  normalizeEvidenceCategory,
  z.enum(EVIDENCE_CATEGORIES).default('GENERAL_NEWS')
);

export const NormalizedFactVsInferenceSchema = z.preprocess(
  (val) => {
    const s = coerceStringValue(val).toUpperCase();
    return s.includes('INFER') || s === 'ASSUMPTION' ? 'INFERENCE' : 'FACT';
  },
  z.enum(['FACT', 'INFERENCE']).default('FACT')
);

/** Normalizes bare domains/URLs into http(s) URL strings, returning undefined when malformed. */
export function normalizeHttpUrl(val: unknown): string | undefined {
  const raw = coerceOptionalString(val);
  if (!raw) return undefined;
  const candidate =
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) && /^([a-z0-9-]+\.)+[a-z]{2,}(\/.*)?$/i.test(raw)
      ? `https://${raw}`
      : raw;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/** Pre-filters raw evidence arrays, normalizing sourceUrl and discarding unparseable empty items. */
export function preprocessEvidenceArray(val: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(val)) return [];
  const filtered: Array<Record<string, unknown>> = [];
  for (const entry of val) {
    if (!entry || typeof entry !== 'object') continue;
    const item = { ...(entry as Record<string, unknown>) };
    const normalizedUrl = normalizeHttpUrl(item.sourceUrl ?? item.url ?? item.source);
    const claim = coerceStringValue(item.claim ?? item.summary ?? item.title);
    if (!normalizedUrl || claim.length < 3) continue;
    item.sourceUrl = normalizedUrl;
    item.claim = claim;
    filtered.push(item);
  }
  return filtered;
}

/** Normalizes rejectedClaims items whether returned as strings or { claim, reason } objects. */
export function preprocessRejectedClaimsArray(val: unknown): Array<{ claim: string; reason: string }> {
  if (!Array.isArray(val)) return [];
  const out: Array<{ claim: string; reason: string }> = [];
  for (const entry of val) {
    if (typeof entry === 'string') {
      const text = entry.trim();
      if (text) out.push({ claim: text, reason: 'Flagged by Evidence Reviewer' });
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      const claim = coerceStringValue(obj.claim ?? obj.text ?? obj.summary);
      if (!claim) continue;
      const reason = coerceStringValue(obj.reason ?? obj.detail ?? obj.explanation) || 'Flagged by Evidence Reviewer';
      out.push({ claim, reason });
    }
  }
  return out;
}

/** Formats Zod validation failures concisely for backend logs and UI error banners. */
export function formatZodContractError(stageLabel: string, err: unknown): string {
  const issues =
    err instanceof ZodError
      ? err.issues
      : Array.isArray((err as any)?.issues)
        ? ((err as any).issues as Array<{ path?: Array<string | number>; message?: string }>)
        : null;

  if (issues && issues.length > 0) {
    const formatted = issues.slice(0, 4).map((issue) => {
      const pathStr = issue.path && issue.path.length > 0 ? issue.path.join('.') : 'root';
      return `${pathStr}: ${issue.message || 'invalid value'}`;
    });
    const extra = issues.length > 4 ? ` (+${issues.length - 4} more)` : '';
    return `${stageLabel}: ${formatted.join('; ')}${extra}`;
  }

  return `${stageLabel}: ${(err as any)?.message || 'invalid output'}`;
}
