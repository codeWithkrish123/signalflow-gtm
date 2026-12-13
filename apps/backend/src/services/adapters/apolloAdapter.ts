import { Company, ContactPerson } from '@signalflow/shared';
import { safeFetch } from '../safeFetch.js';

export interface ProviderHttpError {
  status: number;
  message: string;
  endpoint: string;
}

/**
 * Scrapes live website metadata for real title and description directly from the domain
 */
async function scrapeLiveMetadata(domain: string): Promise<{ title?: string; description?: string } | null> {
  try {
    const res = await safeFetch(`https://${domain}`, {
      timeoutMs: 4000,
      maxRedirects: 3,
      maxBytes: 256 * 1024,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 SignalFlow/1.0',
        Accept: 'text/html,application/xhtml+xml',
      },
    });

    if (!res.ok) return null;

    const html = res.text;
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const descMatch =
      html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i);

    const title = titleMatch ? titleMatch[1].trim().replace(/\s*[\-\|].*$/, '') : undefined;
    const description = descMatch ? descMatch[1].trim() : undefined;

    return { title, description };
  } catch {
    return null;
  }
}

/**
 * Searches for real live contacts/decision makers at the organization via Apollo's People Search API
 */
async function fetchApolloPeople(
  domain: string,
  apiKey: string
): Promise<{ contacts: ContactPerson[]; error?: ProviderHttpError }> {
  try {
    const res = await fetch('https://api.apollo.io/v1/mixed_people/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        'X-Api-Key': apiKey,
      },
      body: JSON.stringify({
        q_organization_domains: domain,
        page: 1,
        per_page: 5,
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const message = `Apollo People Search HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`;
      console.warn(`[ApolloAdapter] ${message}`);
      return {
        contacts: [],
        error: { status: res.status, message, endpoint: 'mixed_people/search' },
      };
    }

    const data = (await res.json()) as any;
    const people = data.people || [];

    const contacts: ContactPerson[] = people.flatMap((p: any) => {
      const fullName = p.name || `${p.first_name || ''} ${p.last_name || ''}`.trim();
      if (!fullName || !p.title) return [];
      const contactPoints: ContactPerson['contactPoints'] = [];
      if (p.email) {
        contactPoints.push({
          type: 'email',
          value: p.email,
          verificationStatus: p.email_status === 'verified' ? 'verified' : 'guessed',
          source: 'Apollo.io Live Directory',
          lastVerifiedAt: new Date().toISOString(),
        });
      }

      const seniorityValues: ContactPerson['seniority'][] = [
        'C-Level',
        'VP',
        'Director',
        'Manager',
        'Individual Contributor',
        'Other',
      ];
      return [{
        companyDomain: domain,
        fullName,
        firstName: p.first_name,
        lastName: p.last_name,
        title: p.title,
        department: p.departments?.[0] || undefined,
        seniority: seniorityValues.includes(p.seniority) ? p.seniority : undefined,
        linkedinUrl: p.linkedin_url,
        contactPoints,
      }];
    });

    return { contacts };
  } catch (err: any) {
    console.warn(`[ApolloAdapter] People search failed for ${domain}:`, err.message);
    return {
      contacts: [],
      error: { status: 0, message: err?.message || 'Network failure', endpoint: 'mixed_people/search' },
    };
  }
}

export async function fetchApolloData(
  domain: string,
  apiKey?: string
): Promise<{
  companyPartial?: Partial<Company>;
  contacts: ContactPerson[];
  source: 'apollo' | 'website' | 'domain';
  orgError?: ProviderHttpError;
  peopleError?: ProviderHttpError;
}> {
  const cleanDomain = domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const strictByok = String(process.env.BYOK_STRICT_ISOLATION || '').toLowerCase() === 'true';
  const effectiveKey = apiKey !== undefined ? apiKey : strictByok ? '' : process.env.APOLLO_API_KEY;
  let orgError: ProviderHttpError | undefined;
  let peopleError: ProviderHttpError | undefined;

  // 1. Check Apollo API if key is present
  if (effectiveKey && effectiveKey.length > 5) {
    try {
      const [orgRes, peopleResult] = await Promise.all([
        fetch(
          `https://api.apollo.io/v1/organizations/enrich?domain=${encodeURIComponent(cleanDomain)}`,
          {
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-cache',
              'X-Api-Key': effectiveKey,
            },
          }
        ),
        fetchApolloPeople(cleanDomain, effectiveKey),
      ]);

      peopleError = peopleResult.error;
      const realContacts = peopleResult.contacts;

      if (!orgRes.ok) {
        const errBody = await orgRes.text().catch(() => '');
        orgError = {
          status: orgRes.status,
          message: `Apollo Organization Enrich HTTP ${orgRes.status}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`,
          endpoint: 'organizations/enrich',
        };
        console.warn(`[ApolloAdapter] ${orgError.message}`);
      } else {
        const orgData = (await orgRes.json()) as any;
        const org = orgData.organization;
        if (org) {
          const companyPartial: Partial<Company> = {
            name: org.name || undefined,
            description: org.short_description || org.seo_description,
            industry: org.industry,
            employeeRange: org.estimated_num_employees ? `${org.estimated_num_employees} employees` : undefined,
            employeeCount: org.estimated_num_employees,
            websiteUrl: org.website_url || `https://${cleanDomain}`,
            logoUrl: org.logo_url,
            linkedinUrl: org.linkedin_url,
            twitterUrl: org.twitter_url,
            headquarters: {
              city: org.city || undefined,
              state: org.state || undefined,
              country: org.country || undefined,
            },
          };

          return {
            companyPartial,
            contacts: realContacts,
            source: 'apollo',
            ...(peopleError ? { peopleError } : {}),
          };
        }
      }
    } catch (err) {
      const msg = (err as Error).message;
      orgError = { status: 0, message: msg, endpoint: 'organizations/enrich' };
      console.warn('[ApolloAdapter] Live API call failed:', msg);
    }
  }

  // 2. Real-Time Live Website Scrape (No hardcoded/mock data fallback)
  const liveMeta = await scrapeLiveMetadata(cleanDomain);

  return {
    companyPartial: {
      name: liveMeta?.title,
      domain: cleanDomain,
      websiteUrl: `https://${cleanDomain}`,
      description: liveMeta?.description,
    },
    contacts: [],
    source: liveMeta?.title || liveMeta?.description ? 'website' : 'domain',
    ...(orgError ? { orgError } : {}),
    ...(peopleError ? { peopleError } : {}),
  };
}
