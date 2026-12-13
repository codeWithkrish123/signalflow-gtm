export interface ExtractedJobPosting {
  platform: 'GREENHOUSE' | 'LEVER' | 'ASHBY' | 'WORKABLE' | 'SCRAPED';
  title: string;
  department?: string;
  location?: string;
  url?: string;
  matchedKeywords: string[];
  descriptionSnippet?: string;
  postedAt?: string;
}

export class AtsJobProber {
  private painKeywords = [
    'etl',
    'elt',
    'data pipeline',
    'data pipelines',
    'data warehouse',
    'data warehousing',
    'airflow',
    'prefect',
    'dagster',
    'fivetran',
    'dbt',
    'kafka',
    'snowflake',
    'bigquery',
    'databricks',
    'redshift',
    'schema drift',
    'data quality',
    'data integration',
    'custom scripts',
    'analytics engineer',
    'data engineer',
  ];

  public async probeCompanyJobs(domain: string, companyName?: string): Promise<ExtractedJobPosting[]> {
    const slug = domain.split('.')[0].toLowerCase();
    const results: ExtractedJobPosting[] = [];

    // Probe in parallel with short timeout to prevent slow discovery
    const probes = await Promise.allSettled([
      this.probeGreenhouse(slug),
      this.probeLever(slug),
      this.probeAshby(slug),
    ]);

    for (const p of probes) {
      if (p.status === 'fulfilled' && p.value.length > 0) {
        results.push(...p.value);
      }
    }

    return results;
  }

  private matchPain(text: string): string[] {
    const lower = text.toLowerCase();
    const matched: string[] = [];
    for (const kw of this.painKeywords) {
      if (lower.includes(kw)) {
        matched.push(kw);
      }
    }
    return matched;
  }

  private async probeGreenhouse(slug: string): Promise<ExtractedJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);

      const res = await fetch(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`, {
        signal: controller.signal,
        headers: { 'Accept': 'application/json' },
      });
      clearTimeout(timeout);

      if (!res.ok) return [];

      const data = (await res.json()) as any;
      const jobs = data.jobs || [];
      const extracted: ExtractedJobPosting[] = [];

      for (const job of jobs) {
        const fullContent = `${job.title || ''} ${job.content || ''}`;
        const matched = this.matchPain(fullContent);

        if (matched.length > 0 || /data|pipeline|warehouse|engineer|analytics/i.test(job.title)) {
          extracted.push({
            platform: 'GREENHOUSE',
            title: job.title,
            department: job.departments?.[0]?.name || 'Engineering',
            location: job.location?.name || 'Remote',
            url: job.absolute_url,
            matchedKeywords: matched,
            descriptionSnippet: job.content ? job.content.replace(/<[^>]*>?/gm, '').slice(0, 280) + '...' : undefined,
            postedAt: job.updated_at,
          });
        }
      }

      return extracted;
    } catch {
      return [];
    }
  }

  private async probeLever(slug: string): Promise<ExtractedJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);

      const res = await fetch(`https://api.lever.co/v0/postings/${slug}?mode=json`, {
        signal: controller.signal,
        headers: { 'Accept': 'application/json' },
      });
      clearTimeout(timeout);

      if (!res.ok) return [];

      const jobs = (await res.json()) as any[];
      const extracted: ExtractedJobPosting[] = [];

      for (const job of jobs) {
        const text = `${job.text || ''} ${job.descriptionPlain || ''}`;
        const matched = this.matchPain(text);

        if (matched.length > 0 || /data|pipeline|warehouse|engineer|analytics/i.test(job.text)) {
          extracted.push({
            platform: 'LEVER',
            title: job.text,
            department: job.categories?.team || 'Engineering',
            location: job.categories?.location || 'Remote',
            url: job.hostedUrl,
            matchedKeywords: matched,
            descriptionSnippet: job.descriptionPlain?.slice(0, 280) + '...',
            postedAt: job.createdAt ? new Date(job.createdAt).toISOString() : undefined,
          });
        }
      }

      return extracted;
    } catch {
      return [];
    }
  }

  private async probeAshby(slug: string): Promise<ExtractedJobPosting[]> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);

      const res = await fetch(`https://api.ashbyhq.com/posting-api/job-board/${slug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!res.ok) return [];

      const data = (await res.json()) as any;
      const jobs = data.jobs || [];
      const extracted: ExtractedJobPosting[] = [];

      for (const job of jobs) {
        const text = `${job.title || ''} ${job.department || ''}`;
        const matched = this.matchPain(text);

        if (matched.length > 0 || /data|pipeline|warehouse|engineer|analytics/i.test(job.title)) {
          extracted.push({
            platform: 'ASHBY',
            title: job.title,
            department: job.department || 'Engineering',
            location: job.locationName || 'Remote',
            url: job.jobUrl,
            matchedKeywords: matched,
            descriptionSnippet: `Active posting at ${slug} on AshbyHQ: ${job.title}`,
          });
        }
      }

      return extracted;
    } catch {
      return [];
    }
  }
}

export const atsJobProber = new AtsJobProber();
