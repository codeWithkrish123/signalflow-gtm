import { ContactPerson } from '@signalflow/shared';
import { ProviderHttpError } from './apolloAdapter.js';

export interface HunterDomainSearchResult {
  pattern?: string;
  contacts: ContactPerson[];
  source: 'hunter' | 'unavailable';
  error?: ProviderHttpError;
}

/**
 * Searches real domain email records via Hunter.io Domain Search API without fabricating contacts.
 */
export async function fetchHunterEmails(
  domain: string,
  apiKey?: string
): Promise<HunterDomainSearchResult> {
  const cleanDomain = domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const strictByok = String(process.env.BYOK_STRICT_ISOLATION || '').toLowerCase() === 'true';
  const effectiveKey = apiKey !== undefined ? apiKey : strictByok ? '' : process.env.HUNTER_API_KEY;

  if (!effectiveKey || effectiveKey.trim().length <= 5) {
    return {
      contacts: [],
      source: 'unavailable',
      error: {
        status: 0,
        message: 'HUNTER_API_KEY is not configured in Settings or environment.',
        endpoint: 'v2/domain-search',
      },
    };
  }

  try {
    const res = await fetch(
      `https://api.hunter.io/v2/domain-search?domain=${encodeURIComponent(cleanDomain)}&api_key=${encodeURIComponent(effectiveKey)}&limit=10`
    );

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const message = `Hunter Domain Search HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`;
      console.warn(`[HunterAdapter] ${message}`);
      return {
        contacts: [],
        source: 'unavailable',
        error: { status: res.status, message, endpoint: 'v2/domain-search' },
      };
    }

    const data = (await res.json()) as any;
    const hunterData = data?.data;
    const pattern: string | undefined = hunterData?.pattern || undefined;
    const emails: any[] = Array.isArray(hunterData?.emails) ? hunterData.emails : [];

    const seniorityValues: NonNullable<ContactPerson['seniority']>[] = [
      'C-Level',
      'VP',
      'Director',
      'Manager',
      'Individual Contributor',
      'Other',
    ];

    const contacts: ContactPerson[] = emails
      .filter((e: any) => typeof e?.value === 'string' && e.value.includes('@'))
      .map((e: any) => {
        const normalizedSeniority = seniorityValues.find((s) =>
          String(e.seniority || '').toLowerCase() === s.toLowerCase()
        );
        const verificationStatus: 'verified' | 'guessed' =
          e.verification?.status === 'valid' || (typeof e.confidence === 'number' && e.confidence >= 85)
            ? 'verified'
            : 'guessed';

        return {
          companyDomain: cleanDomain,
          fullName:
            `${e.first_name || ''} ${e.last_name || ''}`.trim() ||
            e.value.split('@')[0],
          firstName: e.first_name || undefined,
          lastName: e.last_name || undefined,
          title: e.position || 'Team Member',
          department: e.department || undefined,
          seniority: normalizedSeniority || (e.seniority === 'executive' ? 'C-Level' : 'Other'),
          linkedinUrl: e.linkedin || undefined,
          contactPoints: [
            {
              type: 'email',
              value: e.value,
              verificationStatus,
              source: 'Hunter.io Domain Search',
              lastVerifiedAt: new Date().toISOString(),
            },
          ],
          confidenceScore: typeof e.confidence === 'number' ? e.confidence : 75,
        };
      });

    return { pattern, contacts, source: 'hunter' };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error calling Hunter API';
    console.warn('[HunterAdapter] Live API call failed:', message);
    return {
      contacts: [],
      source: 'unavailable',
      error: { status: 0, message, endpoint: 'v2/domain-search' },
    };
  }
}
