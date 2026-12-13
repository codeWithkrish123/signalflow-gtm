import { TechObservation } from '@signalflow/shared';
import { ProviderHttpError } from './apolloAdapter.js';

export interface FirecrawlInsightsResult {
  markdown?: string;
  homepageMarkdown?: string;
  detectedInternalTech: TechObservation[];
  error?: ProviderHttpError;
}

const INTERNAL_TECH_CHECKS = [
  { name: 'Salesforce CRM', pattern: /salesforce/i, category: 'CRM & Marketing Automation' as const },
  { name: 'HubSpot CRM', pattern: /hubspot/i, category: 'CRM & Marketing Automation' as const },
  { name: 'Snowflake', pattern: /snowflake/i, category: 'DevOps & Infrastructure' as const },
  { name: 'BigQuery', pattern: /bigquery/i, category: 'DevOps & Infrastructure' as const },
  { name: 'Databricks', pattern: /databricks/i, category: 'DevOps & Infrastructure' as const },
  { name: 'AWS Cloud', pattern: /\baws\b|amazon web services/i, category: 'DevOps & Infrastructure' as const },
  { name: 'PostgreSQL', pattern: /postgres|postgresql/i, category: 'DevOps & Infrastructure' as const },
  { name: 'Zendesk Support', pattern: /zendesk/i, category: 'Support & Customer Experience' as const },
  { name: 'Intercom', pattern: /intercom/i, category: 'Support & Customer Experience' as const },
];

async function firecrawlScrapeUrl(
  targetUrl: string,
  effectiveKey: string
): Promise<{ markdown?: string; error?: ProviderHttpError }> {
  try {
    const res = await fetch('https://api.firecrawl.dev/v1/scrape', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${effectiveKey}`,
      },
      body: JSON.stringify({
        url: targetUrl,
        formats: ['markdown'],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        error: {
          status: res.status,
          message: `Firecrawl scrape HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 160)}` : ''}`,
          endpoint: 'v1/scrape',
        },
      };
    }

    const data = (await res.json()) as any;
    const markdown: string = typeof data?.data?.markdown === 'string' ? data.data.markdown : '';
    return { markdown: markdown || undefined };
  } catch (err) {
    return {
      error: {
        status: 0,
        message: err instanceof Error ? err.message : 'Firecrawl request failed',
        endpoint: 'v1/scrape',
      },
    };
  }
}

export async function scrapeFirecrawlInsights(
  domain: string,
  apiKey?: string,
  options: { includeHomepage?: boolean } = {}
): Promise<FirecrawlInsightsResult> {
  const cleanDomain = domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const strictByok = String(process.env.BYOK_STRICT_ISOLATION || '').toLowerCase() === 'true';
  const effectiveKey = apiKey !== undefined ? apiKey : strictByok ? '' : process.env.FIRECRAWL_API_KEY;
  const detectedInternalTech: TechObservation[] = [];
  const now = new Date().toISOString();

  if (!effectiveKey || effectiveKey.trim().length <= 5) {
    return {
      detectedInternalTech,
      error: {
        status: 0,
        message: 'FIRECRAWL_API_KEY is not configured in Settings or environment.',
        endpoint: 'v1/scrape',
      },
    };
  }

  const careersUrl = `https://${cleanDomain}/careers`;
  const careersRes = await firecrawlScrapeUrl(careersUrl, effectiveKey);
  const careersMarkdown = careersRes.markdown || '';

  let homepageMarkdown: string | undefined;
  let homepageError: ProviderHttpError | undefined;
  if (options.includeHomepage || !careersMarkdown) {
    const homeRes = await firecrawlScrapeUrl(`https://${cleanDomain}`, effectiveKey);
    homepageMarkdown = homeRes.markdown;
    homepageError = homeRes.error;
  }

  const combinedText = `${careersMarkdown}\n${homepageMarkdown || ''}`;
  for (const check of INTERNAL_TECH_CHECKS) {
    if (check.pattern.test(combinedText)) {
      detectedInternalTech.push({
        name: check.name,
        category: check.category,
        status: 'Strong evidence',
        detectedVia: 'CAREERS_NLP',
        evidence: careersMarkdown && check.pattern.test(careersMarkdown)
          ? `Mentioned in job requirements on /careers`
          : `Mentioned on company homepage via Firecrawl`,
        confidenceScore: 85,
        lastSeenAt: now,
      });
    }
  }

  return {
    markdown: careersMarkdown || undefined,
    homepageMarkdown,
    detectedInternalTech,
    ...(careersRes.error && !careersMarkdown && !homepageMarkdown
      ? { error: careersRes.error || homepageError }
      : {}),
  };
}
