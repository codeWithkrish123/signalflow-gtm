'use client';

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Copy,
  Check,
  ExternalLink,
  Mail,
  Sparkles,
  Users,
  XCircle,
  AlertCircle,
  Globe,
} from 'lucide-react';
import { buildMailtoHref, compactHostLabel, isSafeHttpUrl } from '@/lib/outreachMail';

export interface FormattedAgentOutputProps {
  agentName?: string | null;
  value?: unknown;
  structured?: Record<string, any> | null;
  maxHeightClass?: string;
}

function tryParseStructuredPayload(value: unknown, structured?: Record<string, any> | null): any {
  if (structured && typeof structured === 'object') {
    return structured;
  }
  if (value && typeof value === 'object') {
    return value;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fence if model wrapped JSON
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // continue
      }
    }
    // Try extracting the outermost JSON object or array
    const firstObj = trimmed.indexOf('{');
    const lastObj = trimmed.lastIndexOf('}');
    if (firstObj >= 0 && lastObj > firstObj) {
      try {
        return JSON.parse(trimmed.slice(firstObj, lastObj + 1));
      } catch {
        // ignore
      }
    }
    const firstArr = trimmed.indexOf('[');
    const lastArr = trimmed.lastIndexOf(']');
    if (firstArr >= 0 && lastArr > firstArr) {
      try {
        return JSON.parse(trimmed.slice(firstArr, lastArr + 1));
      } catch {
        // ignore
      }
    }
  }
  return null;
}

function formatFieldLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function renderInlineTextWithLinks(text: string): React.ReactNode {
  const tokenRegex = /(https?:\/\/[^\s<>"')]+|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (/^https?:\/\//i.test(part)) {
      const safe = isSafeHttpUrl(part);
      if (safe) {
        return (
          <a
            key={idx}
            href={safe}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sky-700 hover:text-sky-900 underline decoration-sky-300 underline-offset-2 inline-flex items-center gap-0.5 break-all"
          >
            {part}
            <ExternalLink className="h-2.5 w-2.5 inline shrink-0" />
          </a>
        );
      }
    }
    if (/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(part)) {
      return (
        <a
          key={idx}
          href={buildMailtoHref({ to: part })}
          className="text-indigo-700 hover:text-indigo-900 underline decoration-indigo-300 underline-offset-2 font-medium break-all"
        >
          {part}
        </a>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function toStringList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        const obj = item as Record<string, any>;
        return String(obj.name || obj.title || obj.role || obj.claim || obj.detail || '').trim();
      }
      return '';
    })
    .filter(Boolean);
}

const KNOWN_HANDLED_KEYS = new Set([
  'name',
  'domain',
  'industry',
  'description',
  'headquarters',
  'city',
  'country',
  'employeeRange',
  'productOffered',
  'searchObjective',
  'recommendedAngle',
  'verdict',
  'icpName',
  'keyOfferings',
  'products',
  'relevantTechnologies',
  'technologies',
  'targetIndustries',
  'geography',
  'buyingTriggers',
  'customerPainsSolved',
  'painPoints',
  'valuePropositions',
  'useCases',
  'fitRationale',
  'disqualificationFlags',
  'disqualifyingCriteria',
  'suggestedDiscoveryQueries',
  'prioritizedNames',
  'recommendedBuyerPersonas',
  'buyerRoles',
  'decisionMakers',
  'hiringIntentHighlights',
  'contacts',
  'contactGapReason',
  'outreachEmail',
  'suggestedColdEmail',
  'approvedClaims',
  'rejectedClaims',
  'evidence',
  'relevanceNotes',
  'contradictions',
  'missingInformation',
  'unknownFields',
  'assumptions',
]);

export const FormattedAgentOutput: React.FC<FormattedAgentOutputProps> = ({
  agentName,
  value,
  structured,
  maxHeightClass = 'max-h-72',
}) => {
  const [showRaw, setShowRaw] = useState(false);
  const [copiedRaw, setCopiedRaw] = useState(false);

  const parsed = useMemo(() => tryParseStructuredPayload(value, structured), [value, structured]);

  const rawString = useMemo(() => {
    if (typeof value === 'string' && value.trim()) {
      return parsed ? JSON.stringify(parsed, null, 2) : value;
    }
    if (parsed) return JSON.stringify(parsed, null, 2);
    return value == null ? '' : String(value);
  }, [value, parsed]);

  const handleCopy = () => {
    if (!rawString) return;
    navigator.clipboard.writeText(rawString);
    setCopiedRaw(true);
    setTimeout(() => setCopiedRaw(false), 1800);
  };

  if (!rawString && !parsed) {
    return <p className="text-[11px] text-slate-400 italic">No output recorded yet.</p>;
  }

  if (showRaw) {
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
            Raw Agent Output {agentName ? `· ${agentName}` : ''}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold"
            >
              {copiedRaw ? <Check className="h-2.5 w-2.5 text-emerald-600" /> : <Copy className="h-2.5 w-2.5" />}
              <span>{copiedRaw ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowRaw(false)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-semibold border border-indigo-200"
            >
              <Sparkles className="h-2.5 w-2.5" />
              <span>Formatted View</span>
            </button>
          </div>
        </div>
        <pre
          className={`whitespace-pre-wrap break-words text-[11px] font-mono bg-slate-900 text-emerald-300 rounded-lg p-3 ${maxHeightClass} overflow-y-auto leading-relaxed`}
        >
          {rawString}
        </pre>
      </div>
    );
  }

  // Plain prose fallback when agent didn't output JSON
  if (!parsed || typeof parsed !== 'object') {
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-600">
            Summary Output
          </span>
          <button
            type="button"
            onClick={() => setShowRaw(true)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600 text-[10px] font-semibold"
          >
            <Code2 className="h-2.5 w-2.5" />
            <span>Raw Text</span>
          </button>
        </div>
        <div
          className={`bg-white border border-slate-200/80 rounded-lg p-2.5 text-[11px] text-slate-700 leading-relaxed space-y-1.5 ${maxHeightClass} overflow-y-auto`}
        >
          {String(rawString)
            .split(/\n+/)
            .filter(Boolean)
            .map((line, i) => (
              <p key={i} className="break-words">
                {renderInlineTextWithLinks(line)}
              </p>
            ))}
        </div>
      </div>
    );
  }

  const obj: Record<string, any> = Array.isArray(parsed) ? { items: parsed } : parsed;

  const companyName = obj.name || obj.icpName;
  const domain = obj.domain;
  const industry = obj.industry;
  const description = obj.description || obj.searchObjective;
  const recommendedAngle = obj.recommendedAngle;
  const offerings = [
    ...toStringList(obj.keyOfferings),
    ...toStringList(obj.products),
    ...toStringList(obj.relevantTechnologies),
    ...toStringList(obj.technologies),
  ];
  const fitReasons = [
    ...toStringList(obj.fitRationale),
    ...toStringList(obj.relevanceNotes),
    ...toStringList(obj.valuePropositions),
  ];
  const personas = [
    ...toStringList(obj.recommendedBuyerPersonas),
    ...toStringList(obj.buyerRoles),
    ...toStringList(obj.decisionMakers),
  ];
  const triggers = [
    ...toStringList(obj.buyingTriggers),
    ...toStringList(obj.hiringIntentHighlights),
    ...toStringList(obj.customerPainsSolved),
    ...toStringList(obj.painPoints),
  ];
  const queries = toStringList(obj.suggestedDiscoveryQueries);
  const industriesList = toStringList(obj.targetIndustries);
  const geoList = toStringList(obj.geography);
  const flags = [
    ...toStringList(obj.disqualificationFlags),
    ...toStringList(obj.disqualifyingCriteria),
  ];
  const evidenceList = Array.isArray(obj.evidence) ? obj.evidence : [];
  const approvedClaims = Array.isArray(obj.approvedClaims) ? obj.approvedClaims : [];
  const rejectedClaims = Array.isArray(obj.rejectedClaims) ? obj.rejectedClaims : [];
  const contactsList = Array.isArray(obj.contacts) ? obj.contacts : [];
  const outreach = obj.outreachEmail || obj.suggestedColdEmail;
  const missingInfo = [
    ...toStringList(obj.missingInformation),
    ...toStringList(obj.unknownFields),
    ...toStringList(obj.contradictions),
  ];

  const remainingEntries = Object.entries(obj).filter(
    ([k, v]) => !KNOWN_HANDLED_KEYS.has(k) && v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)
  );

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-indigo-700">
          <Sparkles className="h-3 w-3 text-indigo-500" />
          <span>Formatted Agent Brief</span>
          {obj.verdict && (
            <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 normal-case font-semibold">
              {String(obj.verdict)}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowRaw(true)}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600 text-[10px] font-semibold"
        >
          <Code2 className="h-2.5 w-2.5" />
          <span>Raw JSON</span>
        </button>
      </div>

      <div className={`space-y-2.5 text-[11px] text-slate-700 ${maxHeightClass} overflow-y-auto pr-1`}>
        {/* Company / Strategy Header Card */}
        {(companyName || industry || obj.headquarters || obj.employeeRange || obj.productOffered || description) && (
          <div className="rounded-xl bg-white border border-slate-200/90 p-2.5 space-y-1.5">
            {(companyName || domain || industry || obj.headquarters || obj.employeeRange) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {companyName && <span className="font-bold text-slate-900 text-xs">{String(companyName)}</span>}
                {domain && (
                  <a
                    href={isSafeHttpUrl(String(domain)) || `https://${String(domain)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 font-mono text-[10px] hover:bg-sky-100"
                  >
                    <Globe className="h-2.5 w-2.5" />
                    {String(domain)}
                  </a>
                )}
                {industry && (
                  <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-semibold">
                    {String(industry)}
                  </span>
                )}
                {obj.employeeRange && (
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-medium">
                    {String(obj.employeeRange)} employees
                  </span>
                )}
                {(obj.headquarters || obj.city || obj.country) && (
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-medium">
                    {[obj.headquarters, obj.city, obj.country].filter(Boolean).join(', ')}
                  </span>
                )}
              </div>
            )}
            {obj.productOffered && (
              <p className="text-[11px] text-slate-600">
                <strong className="text-slate-800">Offering:</strong> {String(obj.productOffered)}
              </p>
            )}
            {description && <p className="text-slate-700 leading-relaxed">{String(description)}</p>}
          </div>
        )}

        {/* Recommended Angle */}
        {recommendedAngle && (
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-2.5 text-emerald-950">
            <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 block mb-0.5">
              Recommended Sales Angle
            </span>
            <p className="font-medium leading-relaxed">{String(recommendedAngle)}</p>
          </div>
        )}

        {/* Pill Lists: Industries, Geography, Offerings, Personas, Triggers */}
        {industriesList.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-bold text-slate-500 uppercase mr-1">Industries:</span>
            {industriesList.map((ind, i) => (
              <span key={i} className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 border border-blue-200 text-[10px] font-medium">
                {ind}
              </span>
            ))}
          </div>
        )}

        {geoList.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-bold text-slate-500 uppercase mr-1">Geography:</span>
            {geoList.map((g, i) => (
              <span key={i} className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-medium">
                {g}
              </span>
            ))}
          </div>
        )}

        {offerings.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-bold text-slate-500 uppercase mr-1">Offerings / Stack:</span>
            {offerings.map((item, i) => (
              <span key={i} className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700 text-[10px] font-medium">
                {item}
              </span>
            ))}
          </div>
        )}

        {personas.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-bold text-slate-500 uppercase mr-1 inline-flex items-center gap-1">
              <Users className="h-3 w-3 text-indigo-500" />
              Target Buyers:
            </span>
            {personas.map((role, i) => (
              <span key={i} className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-semibold">
                {role}
              </span>
            ))}
          </div>
        )}

        {/* Contacts / Email Highlights if present */}
        {contactsList.length > 0 && (
          <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-1.5">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">Discovered Contacts</span>
            {contactsList.map((c: any, idx: number) => {
              const email = c.email || c.contactPoints?.find((cp: any) => cp.type === 'email')?.value;
              const linkedin = isSafeHttpUrl(c.linkedinUrl || c.linkedin_url);
              return (
                <div key={idx} className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-slate-50 rounded-lg px-2 py-1.5">
                  <div>
                    <span className="font-semibold text-slate-900">{c.fullName || c.full_name || 'Contact'}</span>
                    {(c.title || c.role) && <span className="text-slate-500"> · {c.title || c.role}</span>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {linkedin && (
                      <a
                        href={linkedin}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-semibold hover:bg-blue-100"
                      >
                        LinkedIn
                      </a>
                    )}
                    {email && (
                      <a
                        href={buildMailtoHref({ to: email, companyName: companyName || undefined })}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-semibold hover:bg-indigo-700"
                      >
                        <Mail className="h-2.5 w-2.5" />
                        <span>{email}</span>
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {obj.contactGapReason && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-900 flex items-start gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
            <span>{String(obj.contactGapReason)}</span>
          </div>
        )}

        {/* Bullet Insights */}
        {fitReasons.length > 0 && (
          <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-1">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">Key Takeaways</span>
            <ul className="list-disc pl-4 space-y-0.5">
              {fitReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        )}

        {triggers.length > 0 && (
          <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-1">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">Signals &amp; Pain Points</span>
            <ul className="list-disc pl-4 space-y-0.5">
              {triggers.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>
        )}

        {queries.length > 0 && (
          <div className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-1">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">Search Queries Planned</span>
            <div className="space-y-1">
              {queries.map((q, i) => (
                <div key={i} className="text-[10px] font-mono bg-slate-50 border border-slate-200 rounded px-2 py-1 text-slate-700 break-words">
                  {q}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Outreach Email Card */}
        {outreach && typeof outreach === 'object' && (
          <div className="rounded-xl bg-gradient-to-br from-indigo-50/80 to-sky-50/70 border border-indigo-200 p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-700 flex items-center gap-1">
                <Mail className="h-3 w-3" />
                Outreach Draft
              </span>
              {outreach.subject && (
                <span className="text-[10px] font-semibold text-indigo-900 bg-white/80 px-2 py-0.5 rounded border border-indigo-200 truncate max-w-[260px]">
                  Subject: {outreach.subject}
                </span>
              )}
            </div>
            {outreach.hook && <p className="text-slate-800 font-medium">{outreach.hook}</p>}
            {outreach.body && <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{outreach.body}</p>}
            {outreach.callToAction && <p className="text-indigo-900 font-semibold">{outreach.callToAction}</p>}
          </div>
        )}

        {/* Evidence Sources */}
        {evidenceList.length > 0 && (
          <div className="space-y-1.5">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">
              Verified Sources ({evidenceList.length})
            </span>
            {evidenceList.slice(0, 6).map((ev: any, idx: number) => {
              const safeUrl = isSafeHttpUrl(ev.sourceUrl || ev.source_url || ev.url);
              return (
                <div key={idx} className="rounded-lg bg-white border border-slate-200 p-2 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {ev.title || ev.category || 'Source Claim'}
                    </span>
                    <span
                      className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase ${
                        String(ev.isFactVsInference || '').toUpperCase() === 'INFERENCE'
                          ? 'bg-amber-50 text-amber-700 border border-amber-200'
                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      }`}
                    >
                      {ev.isFactVsInference || 'FACT'}
                      {ev.confidenceScore != null ? ` · ${ev.confidenceScore}%` : ''}
                    </span>
                  </div>
                  {ev.claim && <p className="text-slate-700 leading-snug">{ev.claim}</p>}
                  {safeUrl && (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[10px] text-sky-700 hover:underline font-medium break-all"
                    >
                      <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                      <span>{compactHostLabel(safeUrl)}</span>
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Approved & Rejected Claims (Reviewer Agent) */}
        {approvedClaims.length > 0 && (
          <div className="rounded-xl bg-white border border-emerald-200 p-2.5 space-y-1.5">
            <span className="text-[10px] font-bold uppercase text-emerald-700 flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3" />
              Approved Claims ({approvedClaims.length})
            </span>
            {approvedClaims.slice(0, 6).map((c: any, idx: number) => {
              const safeUrl = isSafeHttpUrl(c.sourceUrl);
              return (
                <div key={idx} className="text-[11px] border-l-2 border-emerald-400 pl-2 space-y-0.5">
                  <p className="text-slate-800">{c.claim || c.title || String(c)}</p>
                  {safeUrl && (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[10px] text-sky-700 hover:underline"
                    >
                      <ExternalLink className="h-2.5 w-2.5" />
                      <span>{compactHostLabel(safeUrl)}</span>
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {rejectedClaims.length > 0 && (
          <div className="rounded-xl bg-rose-50/60 border border-rose-200 p-2.5 space-y-1">
            <span className="text-[10px] font-bold uppercase text-rose-700 flex items-center gap-1">
              <XCircle className="h-3 w-3" />
              Filtered / Rejected ({rejectedClaims.length})
            </span>
            {rejectedClaims.slice(0, 5).map((r: any, idx: number) => (
              <p key={idx} className="text-rose-900">
                • {typeof r === 'string' ? r : `${r.claim || 'Claim'}${r.reason ? ` — ${r.reason}` : ''}`}
              </p>
            ))}
          </div>
        )}

        {(flags.length > 0 || missingInfo.length > 0) && (
          <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-2 text-amber-900 space-y-0.5">
            <span className="text-[10px] font-bold uppercase text-amber-800 block">Notes &amp; Gaps</span>
            {[...flags, ...missingInfo].map((note, idx) => (
              <p key={idx}>• {note}</p>
            ))}
          </div>
        )}

        {/* Generic Remaining Key/Value Rows */}
        {remainingEntries.length > 0 && (
          <div className="rounded-xl bg-white border border-slate-200 p-2.5 grid grid-cols-1 gap-1.5">
            {remainingEntries.map(([key, val]) => (
              <div key={key} className="text-[11px] flex flex-col gap-0.5 border-b border-slate-100 last:border-b-0 pb-1 last:pb-0">
                <span className="text-[10px] font-bold uppercase text-slate-400">{formatFieldLabel(key)}</span>
                {Array.isArray(val) ? (
                  <div className="flex flex-wrap gap-1">
                    {val.map((item, i) => (
                      <span key={i} className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px]">
                        {typeof item === 'object' ? JSON.stringify(item) : String(item)}
                      </span>
                    ))}
                  </div>
                ) : typeof val === 'object' ? (
                  <span className="text-slate-700 break-words">{JSON.stringify(val)}</span>
                ) : (
                  <span className="text-slate-800 break-words">{renderInlineTextWithLinks(String(val))}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
