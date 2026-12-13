import { TechObservation } from '@signalflow/shared';
import { safeFetch } from './safeFetch.js';

interface HttpSignature {
  name: string;
  category: TechObservation['category'];
  headers?: Record<string, RegExp>;
  htmlPatterns?: RegExp[];
  confidence: number;
}

const HTTP_SIGNATURES: HttpSignature[] = [
  // E-Commerce & Payments
  {
    name: 'Shopify',
    category: 'E-Commerce & Payments',
    headers: { 'x-shopid': /.+/i },
    htmlPatterns: [/cdn\.shopify\.com/i, /Shopify\.theme/i, /shopify-payment/i],
    confidence: 95,
  },
  {
    name: 'Stripe',
    category: 'E-Commerce & Payments',
    htmlPatterns: [/js\.stripe\.com\/v\d/i, /checkout\.stripe\.com/i],
    confidence: 90,
  },
  {
    name: 'WooCommerce',
    category: 'E-Commerce & Payments',
    htmlPatterns: [/woocommerce/i, /wp-content\/plugins\/woocommerce/i],
    confidence: 90,
  },
  // Frontend & CMS
  {
    name: 'Next.js',
    category: 'Frontend & CMS',
    headers: { 'x-powered-by': /Next\.js/i },
    htmlPatterns: [/__NEXT_DATA__/i, /\/_next\/static\//i],
    confidence: 95,
  },
  {
    name: 'Webflow',
    category: 'Frontend & CMS',
    htmlPatterns: [/data-wf-page/i, /assets\.website-files\.com/i],
    confidence: 95,
  },
  {
    name: 'WordPress',
    category: 'Frontend & CMS',
    htmlPatterns: [/\/wp-content\//i, /\/wp-includes\//i, /generator" content="WordPress/i],
    confidence: 90,
  },
  {
    name: 'Framer',
    category: 'Frontend & CMS',
    htmlPatterns: [/framer-sites/i, /framer\.com\/m\//i],
    confidence: 90,
  },
  // Analytics & Tracking
  {
    name: 'Google Analytics 4',
    category: 'Analytics & Tracking',
    htmlPatterns: [/googletagmanager\.com\/gtag\/js\?id=G-/i, /gtag\('config',\s*'G-/i],
    confidence: 95,
  },
  {
    name: 'Segment',
    category: 'Analytics & Tracking',
    htmlPatterns: [/cdn\.segment\.com\/analytics\.js/i, /analytics\.load\(/i],
    confidence: 90,
  },
  {
    name: 'Hotjar',
    category: 'Analytics & Tracking',
    htmlPatterns: [/static\.hotjar\.com\/c\/hotjar-/i],
    confidence: 90,
  },
  {
    name: 'Meta / Facebook Pixel',
    category: 'Analytics & Tracking',
    htmlPatterns: [/connect\.facebook\.net\/en_US\/fbevents\.js/i, /fbq\('init'/i],
    confidence: 90,
  },
  // Chat & Support
  {
    name: 'Intercom Widget',
    category: 'Support & Customer Experience',
    htmlPatterns: [/widget\.intercom\.io/i, /window\.Intercom\(/i],
    confidence: 95,
  },
  {
    name: 'Crisp Chat',
    category: 'Support & Customer Experience',
    htmlPatterns: [/client\.crisp\.chat\/l\.js/i],
    confidence: 95,
  },
  {
    name: 'Cloudflare',
    category: 'Hosting & CDN',
    headers: { server: /cloudflare/i, 'cf-ray': /.+/i },
    confidence: 95,
  },
  {
    name: 'Fastly',
    category: 'Hosting & CDN',
    headers: { 'x-fastly-request-id': /.+/i, 'fastly-restarts': /.+/i },
    confidence: 95,
  },
];

export async function probeDomainHttp(domain: string): Promise<TechObservation[]> {
  const observations: TechObservation[] = [];
  const now = new Date().toISOString();

  const cleanDomain = domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const url = `https://${cleanDomain}`;

  try {
    const res = await safeFetch(url, {
      timeoutMs: 6000,
      maxRedirects: 3,
      maxBytes: 256 * 1024,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 SignalFlow-Crawler/1.0',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });

    if (!res.ok && res.status >= 500) {
      return observations;
    }

    const html = res.text;
    const headers = res.headers;

    for (const sig of HTTP_SIGNATURES) {
      let matched = false;
      let evidence = '';

      // Check headers
      if (sig.headers) {
        for (const [headerName, pattern] of Object.entries(sig.headers)) {
          const val = headers.get(headerName);
          if (val && pattern.test(val)) {
            matched = true;
            evidence = `HTTP Header ${headerName}: ${val}`;
            break;
          }
        }
      }

      // Check HTML patterns
      if (!matched && sig.htmlPatterns) {
        for (const pattern of sig.htmlPatterns) {
          const m = html.match(pattern);
          if (m) {
            matched = true;
            evidence = `Observed script/asset tag matching: ${m[0]}`;
            break;
          }
        }
      }

      if (matched && !observations.some((o) => o.name === sig.name)) {
        observations.push({
          name: sig.name,
          category: sig.category,
          status: 'Observed',
          detectedVia: 'HTML_SCRIPT',
          evidence,
          confidenceScore: sig.confidence,
          lastSeenAt: now,
        });
      }
    }
  } catch (err) {
    // Non-fatal if domain is unreachable or blocks requests
    console.warn(`HTTP Probe warning for ${domain}:`, (err as Error).message);
  }

  return observations;
}
