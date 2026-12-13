import { SignalItem, SignalType } from '@signalflow/shared';

export async function fetchTavilyCompanySignals(
  companyName: string,
  domain: string,
  apiKey?: string,
  serperApiKey?: string
): Promise<SignalItem[]> {
  const signals: SignalItem[] = [];
  const now = new Date().toISOString();
  const strictByok = String(process.env.BYOK_STRICT_ISOLATION || '').toLowerCase() === 'true';
  const effectiveTavilyKey = apiKey !== undefined ? apiKey : strictByok ? '' : process.env.TAVILY_API_KEY;

  // 1. Live Tavily Search API
  if (effectiveTavilyKey && effectiveTavilyKey.length > 5) {
    try {
      const query = `"${companyName}" (funding OR hired OR launches OR partnership OR expanding OR "now hiring")`;
      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: effectiveTavilyKey,
          query,
          search_depth: 'advanced',
          include_answer: false,
          max_results: 5,
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as any;
        const results = data.results || [];

        for (const item of results) {
          const title = item.title || '';
          const snippet = item.content || '';
          const rawDate = item.published_date;
          if (!title || !snippet) {
            continue;
          }
          const publishedAt =
            typeof rawDate === 'string' && !Number.isNaN(Date.parse(rawDate))
              ? new Date(rawDate).toISOString()
              : now;
          let sourceUrl: URL;
          try {
            sourceUrl = new URL(item.url);
          } catch {
            continue;
          }
          const lower = (title + ' ' + snippet).toLowerCase();

          let type: SignalType = 'GENERAL_NEWS';
          let relevance = 65;

          if (/funding|raised|series|round|valuation/i.test(lower)) {
            type = 'FUNDING';
            relevance = 90;
          } else if (/hired|appoints|executive|vp|head of/i.test(lower)) {
            type = 'LEADERSHIP_CHANGE';
            relevance = 85;
          } else if (/hiring|careers|open positions|recruiting/i.test(lower)) {
            type = 'HIRING';
            relevance = 85;
          } else if (/launch|releases|unveils|features/i.test(lower)) {
            type = 'PRODUCT_LAUNCH';
            relevance = 80;
          } else if (/expands|new office|global expansion/i.test(lower)) {
            type = 'EXPANSION';
            relevance = 80;
          } else if (/challenge|struggle|outage|migration|backlog/i.test(lower)) {
            type = 'CHALLENGE_OR_PAIN';
            relevance = 85;
          }

          signals.push({
            type,
            title,
            summary: snippet.slice(0, 240),
            sourceUrl: sourceUrl.toString(),
            publisher: sourceUrl.hostname.replace(/^www\./, ''),
            publishedAt,
            discoveredAt: now,
            confidence: 0,
            relevanceScore: relevance,
            excerptQuote: snippet.slice(0, 160),
          });
        }

        if (signals.length > 0) {
          return signals;
        }
      }
    } catch (err) {
      console.warn('[TavilyAdapter] Live Tavily search error:', (err as Error).message);
    }
  }

  // 2. Real-Time Serper Google News Fallback (if Tavily empty or unavailable)
  const serperKey = serperApiKey !== undefined ? serperApiKey : strictByok ? '' : process.env.SERPER_API_KEY;
  if (serperKey && serperKey.length > 10) {
    try {
      const res = await fetch('https://google.serper.dev/news', {
        method: 'POST',
        headers: {
          'X-API-KEY': serperKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ q: companyName }),
      });

      if (res.ok) {
        const data = (await res.json()) as any;
        const newsItems = data.news || [];

        for (const item of newsItems) {
          const parsedDate = item.date ? new Date(item.date) : undefined;
          const publishedIso =
            parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : now;
          if (!item.title || !item.link) {
            continue;
          }
          signals.push({
            type: 'GENERAL_NEWS',
            title: item.title,
            summary: item.snippet || item.title,
            sourceUrl: item.link,
            publisher: item.source || domain,
            publishedAt: publishedIso,
            discoveredAt: now,
            confidence: 0,
            relevanceScore: 75,
            excerptQuote: item.snippet?.slice(0, 160),
          });
        }

        if (signals.length > 0) {
          return signals;
        }
      }
    } catch (err: any) {
      console.warn('[TavilyAdapter] Live Serper news error:', err.message);
    }
  }

  // Return strictly real observed signals (NO hardcoded fake news)
  return signals;
}
