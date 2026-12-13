import dnsSync from 'dns';
import dnsPromises from 'dns/promises';
import { TechObservation } from '@signalflow/shared';

const resolver = new dnsPromises.Resolver();
try {
  const currentServers = dnsSync.getServers();
  if (!currentServers || currentServers.length === 0 || currentServers.every((s) => s === '127.0.0.1' || s === '::1')) {
    resolver.setServers(['8.8.8.8', '1.1.1.1']);
  }
} catch {
  resolver.setServers(['8.8.8.8', '1.1.1.1']);
}

interface DnsSignature {
  providerName: string;
  category: TechObservation['category'];
  matchPattern: RegExp;
  evidenceType: 'DNS_MX' | 'DNS_TXT' | 'DNS_CNAME';
  confidence: number;
}

const SIGNATURES: DnsSignature[] = [
  // Email & Productivity
  {
    providerName: 'Google Workspace',
    category: 'Email & Productivity',
    matchPattern: /google|aspmx|googlemail/i,
    evidenceType: 'DNS_MX',
    confidence: 95,
  },
  {
    providerName: 'Microsoft 365',
    category: 'Email & Productivity',
    matchPattern: /outlook|protection\.outlook|microsoft/i,
    evidenceType: 'DNS_MX',
    confidence: 95,
  },
  // CRM & Marketing
  {
    providerName: 'HubSpot',
    category: 'CRM & Marketing Automation',
    matchPattern: /hubspot/i,
    evidenceType: 'DNS_TXT',
    confidence: 90,
  },
  {
    providerName: 'Salesforce',
    category: 'CRM & Marketing Automation',
    matchPattern: /salesforce|_desf/i,
    evidenceType: 'DNS_TXT',
    confidence: 88,
  },
  {
    providerName: 'Klaviyo',
    category: 'CRM & Marketing Automation',
    matchPattern: /klaviyo/i,
    evidenceType: 'DNS_TXT',
    confidence: 90,
  },
  {
    providerName: 'SendGrid',
    category: 'CRM & Marketing Automation',
    matchPattern: /sendgrid/i,
    evidenceType: 'DNS_TXT',
    confidence: 85,
  },
  {
    providerName: 'Mailgun',
    category: 'CRM & Marketing Automation',
    matchPattern: /mailgun/i,
    evidenceType: 'DNS_TXT',
    confidence: 85,
  },
  // Support & Customer Experience
  {
    providerName: 'Zendesk',
    category: 'Support & Customer Experience',
    matchPattern: /zendesk/i,
    evidenceType: 'DNS_TXT',
    confidence: 90,
  },
  {
    providerName: 'Intercom',
    category: 'Support & Customer Experience',
    matchPattern: /intercom/i,
    evidenceType: 'DNS_TXT',
    confidence: 90,
  },
  // Hosting & Security
  {
    providerName: 'Cloudflare',
    category: 'Hosting & CDN',
    matchPattern: /cloudflare/i,
    evidenceType: 'DNS_TXT',
    confidence: 85,
  },
];

export async function probeDomainDns(domain: string): Promise<TechObservation[]> {
  const observations: TechObservation[] = [];
  const now = new Date().toISOString();

  try {
    // 1. Check MX Records
    const mxRecords = await resolver.resolveMx(domain).catch(() => []);
    const mxStrings = mxRecords.map((r) => r.exchange);

    for (const mx of mxStrings) {
      for (const sig of SIGNATURES.filter((s) => s.evidenceType === 'DNS_MX')) {
        if (sig.matchPattern.test(mx)) {
          if (!observations.some((o) => o.name === sig.providerName)) {
            observations.push({
              name: sig.providerName,
              category: sig.category,
              status: 'Observed',
              detectedVia: 'DNS_MX',
              evidence: `MX Exchange Record: ${mx}`,
              confidenceScore: sig.confidence,
              lastSeenAt: now,
            });
          }
        }
      }
    }

    // 2. Check TXT Records (SPF, Verification codes)
    const txtRecords = await resolver.resolveTxt(domain).catch(() => []);
    const txtStrings = txtRecords.map((chunks) => chunks.join(' '));

    for (const txt of txtStrings) {
      for (const sig of SIGNATURES.filter((s) => s.evidenceType === 'DNS_TXT')) {
        if (sig.matchPattern.test(txt)) {
          if (!observations.some((o) => o.name === sig.providerName)) {
            observations.push({
              name: sig.providerName,
              category: sig.category,
              status: 'Observed',
              detectedVia: 'DNS_TXT',
              evidence: `TXT / SPF Record: ${txt.slice(0, 100)}...`,
              confidenceScore: sig.confidence,
              lastSeenAt: now,
            });
          }
        }
      }
    }
  } catch (err) {
    // Graceful fallback if DNS resolve fails
    console.warn(`DNS lookup warning for ${domain}:`, (err as Error).message);
  }

  return observations;
}
