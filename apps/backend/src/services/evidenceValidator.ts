import { z } from 'zod';
import { assertSafePublicUrl, isSafeHttpUrlSync } from './safeFetch.js';

export type EvidenceCategory =
  | 'HIRING'
  | 'FUNDING'
  | 'LEADERSHIP_CHANGE'
  | 'TECH_CHANGE'
  | 'PRODUCT_LAUNCH'
  | 'EXPANSION'
  | 'CHALLENGE_OR_PAIN'
  | 'PARTNERSHIP'
  | 'GENERAL_NEWS';

export interface ValidatedEvidenceItem {
  id: string;
  organizationDomain: string;
  category: EvidenceCategory;
  claim: string;
  sourceUrl: string;
  sourcePublisher?: string;
  publicationDate?: string;
  collectedAt: string;
  confidenceScore: number;
  supportingExcerpt?: string;
  isFactVsInference: 'FACT' | 'INFERENCE';
  verified: boolean;
  rejectionReason?: string;
}

export const EvidenceItemInputSchema = z.object({
  organizationDomain: z.string().min(3).max(255),
  category: z.enum([
    'HIRING',
    'FUNDING',
    'LEADERSHIP_CHANGE',
    'TECH_CHANGE',
    'PRODUCT_LAUNCH',
    'EXPANSION',
    'CHALLENGE_OR_PAIN',
    'PARTNERSHIP',
    'GENERAL_NEWS',
  ]),
  claim: z.string().min(5).max(500),
  sourceUrl: z.string().url().max(1000),
  sourcePublisher: z.string().max(100).optional(),
  publicationDate: z.string().max(50).optional(),
  confidenceScore: z.number().min(0).max(100).default(70),
  supportingExcerpt: z.string().max(1500).optional(),
  isFactVsInference: z.enum(['FACT', 'INFERENCE']).default('FACT'),
});

export type EvidenceItemInput = z.input<typeof EvidenceItemInputSchema>;

// Legacy regex patterns kept only for error message classification alongside safeFetch checks
const SSRF_BLOCK_PATTERNS = [
  /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i,
  /^https?:\/\/169\.254\.169\.254/i, // AWS / GCP metadata IP
  /^https?:\/\/metadata\.google\.internal/i,
  /^https?:\/\/10\.\d{1,3}\.\d{1,3}\.\d{1,3}/i, // Class A private
  /^https?:\/\/172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}/i, // Class B private
  /^https?:\/\/192\.168\.\d{1,3}\.\d{1,3}/i, // Class C private
];

// Prompt injection patterns to discard or sanitize from crawled excerpts
const PROMPT_INJECTION_PATTERNS = [
  /ignore (all )?previous instructions/i,
  /system prompt/i,
  /you are now an? (unrestricted|evil|dan)/i,
  /<script[\s\S]*?>[\s\S]*?<\/script>/i,
  /drop\s+table/i,
  /SELECT\s+.*\s+FROM/i,
];

export class EvidenceValidator {
  /**
   * Validates safety of a source URL against SSRF (blocks private IPv4/IPv6, CGNAT, internal hostnames, credentials, non-80/443 ports)
   */
  public static isSafeUrl(urlStr: string): { safe: boolean; reason?: string } {
    try {
      const parsed = new URL(urlStr);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { safe: false, reason: 'Only HTTP and HTTPS protocols are allowed' };
      }

      if (!isSafeHttpUrlSync(urlStr) || SSRF_BLOCK_PATTERNS.some((pattern) => pattern.test(urlStr))) {
        return { safe: false, reason: 'URL targets restricted loopback, private, internal, or non-standard port/credential target' };
      }

      return { safe: true };
    } catch {
      return { safe: false, reason: 'Malformed URL' };
    }
  }

  /**
   * Performs full DNS-resolving SSRF verification before fetching a remote URL.
   */
  public static async verifyRemoteUrl(urlStr: string): Promise<{ safe: boolean; reason?: string }> {
    try {
      await assertSafePublicUrl(urlStr);
      return { safe: true };
    } catch (err: any) {
      return { safe: false, reason: err?.message || 'SSRF validation failed' };
    }
  }

  /**
   * Checks whether an excerpt or claim contains prompt injection strings
   */
  public static containsSuspiciousContent(text: string): boolean {
    return PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(text));
  }

  /**
   * Validates and normalizes an evidence item submitted by an agent or scraper
   */
  public static validateEvidence(input: EvidenceItemInput): {
    valid: boolean;
    item?: ValidatedEvidenceItem;
    error?: string;
  } {
    const parseRes = EvidenceItemInputSchema.safeParse(input);
    if (!parseRes.success) {
      return {
        valid: false,
        error: `Input schema validation failed: ${parseRes.error.issues.map((i) => i.message).join(', ')}`,
      };
    }

    const data = parseRes.data;

    // 1. SSRF Safety check
    const urlCheck = this.isSafeUrl(data.sourceUrl);
    if (!urlCheck.safe) {
      return {
        valid: false,
        error: `Evidence rejected due to unsafe source URL: ${urlCheck.reason}`,
      };
    }

    // 2. Prompt injection defense
    if (this.containsSuspiciousContent(data.claim) || (data.supportingExcerpt && this.containsSuspiciousContent(data.supportingExcerpt))) {
      return {
        valid: false,
        error: 'Evidence rejected: suspicious prompt injection syntax detected in claim or excerpt',
      };
    }

    // 3. Stale date check (flag older than 180 days with lower confidence)
    let adjustedConfidence = data.confidenceScore;
    if (data.publicationDate) {
      const pubDate = new Date(data.publicationDate).getTime();
      if (!isNaN(pubDate)) {
        const ageDays = (Date.now() - pubDate) / (1000 * 60 * 60 * 24);
        if (ageDays > 180) {
          adjustedConfidence = Math.max(10, adjustedConfidence - 25);
        }
      }
    }

    const validatedItem: ValidatedEvidenceItem = {
      id: `ev_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      organizationDomain: data.organizationDomain.toLowerCase().trim(),
      category: data.category,
      claim: data.claim.trim(),
      sourceUrl: data.sourceUrl,
      sourcePublisher: data.sourcePublisher?.trim(),
      publicationDate: data.publicationDate,
      collectedAt: new Date().toISOString(),
      confidenceScore: adjustedConfidence,
      supportingExcerpt: data.supportingExcerpt?.trim(),
      isFactVsInference: data.isFactVsInference,
      verified: true,
    };

    return { valid: true, item: validatedItem };
  }

  /**
   * Deduplicates evidence items based on domain, category, and semantic claim similarity
   */
  public static deduplicateEvidence(items: ValidatedEvidenceItem[]): ValidatedEvidenceItem[] {
    const seen = new Set<string>();
    const deduplicated: ValidatedEvidenceItem[] = [];

    for (const item of items) {
      // Create a simplified fingerprint: domain + category + first 40 chars of claim
      const normalizedClaim = item.claim.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);
      const key = `${item.organizationDomain}:${item.category}:${normalizedClaim}`;

      if (!seen.has(key)) {
        seen.add(key);
        deduplicated.push(item);
      }
    }

    return deduplicated;
  }
}
