'use client';

import React, { useState } from 'react';
import {
  Building2,
  ExternalLink,
  Users,
  Cpu,
  Newspaper,
  Mail,
  Copy,
  Check,
  Flame,
  ShieldCheck,
  TrendingUp,
  MapPin,
  Calendar,
  Sparkles,
  Award,
  ChevronRight,
  Bot,
  AlertTriangle,
  Send,
} from 'lucide-react';
import { Dossier } from '@signalflow/shared';
import { GuildsAgentsList } from './GuildsRunActivityPanel';
import { CompanyLogo } from '@/components/CompanyLogo';
import { buildMailtoHref, isSafeHttpUrl } from '@/lib/outreachMail';

interface DossierViewProps {
  dossier: Dossier;
}

export const DossierView: React.FC<DossierViewProps> = ({ dossier }) => {
  const [copiedEmail, setCopiedEmail] = useState<string | null>(null);
  const [copiedPitch, setCopiedPitch] = useState(false);

  const company = dossier?.company || ({ name: 'Unknown', domain: 'unknown', websiteUrl: '' } as Dossier['company']);
  const contacts = Array.isArray(dossier?.contacts) ? dossier.contacts : [];
  const technographics = Array.isArray(dossier?.technographics) ? dossier.technographics : [];
  const signals = Array.isArray(dossier?.signals) ? dossier.signals : [];
  const scores = dossier?.scores || ({
    icpFitScore: 0,
    buyingIntentScore: 0,
    dataConfidenceScore: 0,
    priorityScore: 0,
    fitBreakdown: { notes: [] },
    intentBreakdown: { rawSignalCount: 0, decayedPoints: 0, topSignals: [], notes: [] },
    confidenceBreakdown: { notes: [] },
  } as unknown as Dossier['scores']);
  const rawBody = scores?.suggestedColdEmail?.body || '';
  const safeCompanyLinkedin = isSafeHttpUrl(company.linkedinUrl);
  const safeCompanyTwitter = isSafeHttpUrl(company.twitterUrl);
  const primaryEmailContact = contacts.find((c) =>
    (c.contactPoints || []).some((p) => p.type === 'email' && Boolean(p.value))
  );
  const primaryEmailAddr =
    primaryEmailContact?.contactPoints?.find((p) => p.type === 'email' && Boolean(p.value))?.value || '';

  const copyToClipboard = (text: string, type: 'email' | 'pitch', id?: string) => {
    navigator.clipboard.writeText(text);
    if (type === 'email' && id) {
      setCopiedEmail(id);
      setTimeout(() => setCopiedEmail(null), 2000);
    } else if (type === 'pitch') {
      setCopiedPitch(true);
      setTimeout(() => setCopiedPitch(false), 2000);
    }
  };

  // Group technographics by category
  const techByCategory = technographics.reduce((acc, t) => {
    const cat = t?.category || 'Other';
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(t);
    return acc;
  }, {} as Record<string, typeof technographics>);

  return (
    <div className="w-full max-w-5xl mx-auto space-y-6 pb-20 animate-fadeIn">
      {/* 1. Account Header Banner */}
      <div className="p-6 sm:p-7 rounded-3xl bg-white border border-slate-200/90 shadow-card flex flex-col md:flex-row md:items-center justify-between gap-6 transition-all hover:shadow-card-hover">
        <div className="flex items-start space-x-5">
          <CompanyLogo
            name={company.name}
            domain={company.domain}
            logoUrl={company.logoUrl}
            size="lg"
          />
          <div>
            <div className="flex items-center flex-wrap gap-2.5">
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                {company.name}
              </h2>
              <a
                href={company.websiteUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-semibold border border-sky-200/70 transition-colors"
              >
                <span>{company.domain}</span>
                <ExternalLink className="h-3 w-3" />
              </a>
              {safeCompanyLinkedin && (
                <a
                  href={safeCompanyLinkedin}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold border border-blue-200 transition-colors"
                >
                  <span>LinkedIn</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {safeCompanyTwitter && (
                <a
                  href={safeCompanyTwitter}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold border border-slate-200 transition-colors"
                >
                  <span>X / Twitter</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {dossier.researchSource === 'GUILDS_4_AGENT' ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200">
                  <Bot className="h-3 w-3" /> Guilds 4-Agent Verified
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[11px] font-semibold border border-amber-200">
                  <AlertTriangle className="h-3 w-3" /> Needs Agent Refresh
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-slate-600 mt-1.5 max-w-2xl leading-relaxed">
              {company.description || 'Company description not reported'}
            </p>
            <div className="flex flex-wrap items-center gap-4 mt-3 text-xs text-slate-500 font-medium">
              <span className="flex items-center space-x-1.5">
                <Building2 className="h-3.5 w-3.5 text-slate-400" />
                <span>{company.industry || 'Industry not reported'}</span>
              </span>
              <span className="flex items-center space-x-1.5">
                <Users className="h-3.5 w-3.5 text-slate-400" />
                <span>{company.employeeRange || 'Employee range not reported'}</span>
              </span>
              <span className="flex items-center space-x-1.5">
                <MapPin className="h-3.5 w-3.5 text-slate-400" />
                <span>
                  {[company.headquarters?.city, company.headquarters?.state, company.headquarters?.country]
                    .filter(Boolean)
                    .join(', ') || 'Headquarters not reported'}
                </span>
              </span>
            </div>
          </div>
        </div>

        {/* Priority Rating Badge */}
        <div className="flex md:flex-col items-center md:items-end justify-between md:justify-center p-4 rounded-2xl bg-gradient-to-br from-sky-50/70 to-emerald-50/50 border border-sky-100 flex-shrink-0">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
            Overall Intent Priority
          </span>
          <div className="flex items-baseline space-x-1 mt-1">
            <span className="text-3xl sm:text-4xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-emerald-600 to-teal-600">
              {scores.priorityScore}
            </span>
            <span className="text-xs text-slate-400 font-semibold">/100</span>
          </div>
          <span className="mt-1 text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold border border-emerald-200">
            {scores.priorityScore >= 70 ? 'High Intent Target' : 'Moderate Match'}
          </span>
        </div>
      </div>

      {/* 2. Three-Pillar Score Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Pillar 1: ICP Fit */}
        <div className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-card flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center space-x-2">
                <div className="p-2 rounded-xl bg-sky-50 text-sky-600">
                  <Building2 className="h-4 w-4" />
                </div>
                <span className="text-xs font-bold text-slate-800">ICP Fit Score</span>
              </div>
              <span className="text-2xl font-extrabold text-sky-600">{scores.icpFitScore}%</span>
            </div>
            {/* Progress bar */}
            <div className="w-full bg-slate-100 rounded-full h-1.5 mb-3">
              <div
                className="bg-sky-500 h-1.5 rounded-full"
                style={{ width: `${scores.icpFitScore}%` }}
              />
            </div>
            <div className="space-y-1.5 text-xs text-slate-600">
              {(scores.fitBreakdown?.notes || []).slice(0, 3).map((note, idx) => (
                <div key={idx} className="flex items-start space-x-1.5">
                  <span className="text-sky-500 font-bold mt-0.5">•</span>
                  <span className="leading-tight">{note}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Pillar 2: Buying Intent */}
        <div className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-card flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center space-x-2">
                <div className="p-2 rounded-xl bg-amber-50 text-amber-600">
                  <TrendingUp className="h-4 w-4" />
                </div>
                <div>
                  <span className="text-xs font-bold text-slate-800">Buying Intent</span>
                  <span className="block text-[10px] text-amber-600 font-medium">Half-Life Decayed</span>
                </div>
              </div>
              <span className="text-2xl font-extrabold text-amber-600">{scores.buyingIntentScore}%</span>
            </div>
            {/* Progress bar */}
            <div className="w-full bg-slate-100 rounded-full h-1.5 mb-3">
              <div
                className="bg-amber-500 h-1.5 rounded-full"
                style={{ width: `${scores.buyingIntentScore}%` }}
              />
            </div>
            <div className="space-y-1.5 text-xs text-slate-600">
              {(scores.intentBreakdown?.notes || []).slice(0, 3).map((note, idx) => (
                <div key={idx} className="flex items-start space-x-1.5">
                  <span className="text-amber-500 font-bold mt-0.5">•</span>
                  <span className="leading-tight">{note}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Pillar 3: Data Confidence */}
        <div className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-card flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center space-x-2">
                <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <span className="text-xs font-bold text-slate-800">Data Confidence</span>
              </div>
              <span className="text-2xl font-extrabold text-emerald-600">
                {scores.dataConfidenceScore}%
              </span>
            </div>
            {/* Progress bar */}
            <div className="w-full bg-slate-100 rounded-full h-1.5 mb-3">
              <div
                className="bg-emerald-500 h-1.5 rounded-full"
                style={{ width: `${scores.dataConfidenceScore}%` }}
              />
            </div>
            <div className="space-y-1.5 text-xs text-slate-600">
              {(scores.confidenceBreakdown?.notes || []).slice(0, 3).map((note, idx) => (
                <div key={idx} className="flex items-start space-x-1.5">
                  <span className="text-emerald-500 font-bold mt-0.5">•</span>
                  <span className="leading-tight">{note}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 2.5 Guilds 4-Agent Provenance & Outputs */}
      {Array.isArray(dossier.providerDiagnostics?.guilds?.agents) &&
        dossier.providerDiagnostics.guilds.agents.length > 0 && (
          <div className="p-6 rounded-3xl bg-white border border-indigo-200/90 shadow-card space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center space-x-2">
                <div className="p-2 rounded-xl bg-indigo-50 text-indigo-600">
                  <Bot className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Guilds 4-Agent Research Outputs
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Click any agent below to inspect its exact Run ID and output from Guilds.
                  </p>
                </div>
              </div>
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                {dossier.providerDiagnostics.guilds.agentsCompleted ?? dossier.providerDiagnostics.guilds.agents.length}/
                {dossier.providerDiagnostics.guilds.agentsTotal ?? dossier.providerDiagnostics.guilds.agents.length} Completed
              </span>
            </div>
            <GuildsAgentsList
              agents={dossier.providerDiagnostics.guilds.agents}
              guildName={dossier.providerDiagnostics.guilds.guildName}
              overallStatus={dossier.providerDiagnostics.guilds.status}
            />
          </div>
        )}

      {/* 3. Decision Makers & Verified Leads Table */}
      <div className="p-6 rounded-3xl bg-white border border-slate-200/90 shadow-card">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center space-x-2">
            <div className="p-2 rounded-xl bg-sky-50 text-blue-600">
              <Users className="h-4 w-4" />
            </div>
            <h3 className="text-base font-bold text-slate-900">
              Decision Makers & Verified Stakeholders
            </h3>
          </div>
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
            {contacts.length} Contact{contacts.length === 1 ? '' : 's'} Identified
          </span>
        </div>

        {contacts.length === 0 ? (
          <div className="py-5 text-center space-y-2">
            <p className="text-xs text-slate-500">
              No direct decision makers discovered for this target domain.
            </p>
            {(dossier.providerDiagnostics?.apolloPeople?.error ||
              dossier.providerDiagnostics?.hunter?.error ||
              dossier.providerDiagnostics?.contactGapReason) && (
              <div className="max-w-xl mx-auto p-3 rounded-xl bg-amber-50 border border-amber-200 text-left text-[11px] text-amber-900 space-y-0.5">
                {dossier.providerDiagnostics?.apolloPeople?.error && (
                  <p>Apollo People Search: {dossier.providerDiagnostics.apolloPeople.error}</p>
                )}
                {dossier.providerDiagnostics?.hunter?.error && (
                  <p>Hunter.io: {dossier.providerDiagnostics.hunter.error}</p>
                )}
                {dossier.providerDiagnostics?.contactGapReason && (
                  <p>{dossier.providerDiagnostics.contactGapReason}</p>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider border-y border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Name</th>
                  <th className="py-2.5 px-3">Role / Title</th>
                  <th className="py-2.5 px-3">Email Contact</th>
                  <th className="py-2.5 px-3">Source & Verification</th>
                  <th className="py-2.5 px-3 text-right">Profiles</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {contacts.map((contact, idx) => {
                  const emailPt = (contact.contactPoints || []).find((p) => p.type === 'email');
                  return (
                    <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-3 font-bold text-slate-900">{contact.fullName}</td>
                      <td className="py-3 px-3 text-slate-600">{contact.title}</td>
                      <td className="py-3 px-3 font-mono">
                        {emailPt ? (
                          <div className="flex items-center space-x-2">
                            <span className="text-sky-700 font-semibold">{emailPt.value}</span>
                            <button
                              onClick={() => copyToClipboard(emailPt.value, 'email', contact.fullName)}
                              className="text-slate-400 hover:text-sky-600 transition-colors p-1 rounded"
                              title="Copy email address"
                            >
                              {copiedEmail === contact.fullName ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <a
                              href={buildMailtoHref({
                                to: emailPt.value,
                                subject: scores?.suggestedColdEmail?.subject,
                                hook: scores?.suggestedColdEmail?.hook,
                                body: scores?.suggestedColdEmail?.body,
                                callToAction: scores?.suggestedColdEmail?.callToAction,
                                companyName: company.name,
                              })}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-sans text-[10px] font-semibold transition-colors"
                              title="Open default mail client with pre-filled outreach draft"
                            >
                              <Send className="h-2.5 w-2.5" />
                              <span>Send Email</span>
                            </a>
                          </div>
                        ) : (
                          <span className="text-slate-400">Pending</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${emailPt?.verificationStatus === 'verified'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}
                        >
                          {emailPt?.source || 'Pattern'} ({emailPt?.verificationStatus || 'unverified'})
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        {contact.linkedinUrl && (
                          <a
                            href={contact.linkedinUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center text-slate-500 hover:text-sky-600 font-medium"
                          >
                            <span>LinkedIn</span>
                            <ExternalLink className="h-3 w-3 ml-1" />
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 4. Technographics & Platform Usage Detection */}
      <div className="p-6 rounded-3xl bg-white border border-slate-200/90 shadow-card">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center space-x-2">
            <div className="p-2 rounded-xl bg-cyan-50 text-cyan-600">
              <Cpu className="h-4 w-4" />
            </div>
            <h3 className="text-base font-bold text-slate-900">
              Technographics & Platform Detection
            </h3>
          </div>
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
            {technographics.length} Detected Tool{technographics.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Object.keys(techByCategory).length === 0 && (
            <p className="md:col-span-2 text-xs text-slate-500 py-4 text-center">
              No technologies were confirmed by the available DNS, HTTP, or Firecrawl checks.
            </p>
          )}
          {Object.entries(techByCategory).map(([category, items]) => (
            <div key={category} className="p-4 rounded-2xl bg-slate-50/70 border border-slate-200/80">
              <span className="text-xs font-bold text-slate-700 block mb-2">{category}</span>
              <div className="flex flex-wrap gap-2">
                {items.map((tech: any, idx) => (
                  <div
                    key={idx}
                    className="flex items-center space-x-2 px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-xs shadow-xs"
                    title={tech?.evidence || tech?.evidence_snippet || ''}
                  >
                    <span className="font-semibold text-slate-800">{tech?.name || tech?.technology_name || 'Unknown'}</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 text-slate-500 font-mono">
                      {String(tech?.detectedVia || tech?.detection_method || 'OBSERVED').replace(/_/g, ' ')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 5. Trigger Events Timeline (News & Growth Signals) */}
      <div className="p-6 rounded-3xl bg-white border border-slate-200/90 shadow-card">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center space-x-2">
            <div className="p-2 rounded-xl bg-amber-50 text-amber-600">
              <Newspaper className="h-4 w-4" />
            </div>
            <h3 className="text-base font-bold text-slate-900">
              Real-Time Market Signals & Trigger Events
            </h3>
          </div>
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
            {signals.length} Signal{signals.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="space-y-3">
          {signals.length === 0 && (
            <p className="text-xs text-slate-500 py-4 text-center">
              No current buying signals were returned by the configured search providers.
            </p>
          )}
          {signals.map((sig, idx) => (
            <div
              key={idx}
              className="p-4 rounded-2xl bg-slate-50/60 border border-slate-200/80 hover:border-sky-300 hover:bg-white transition-all shadow-xs"
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 uppercase tracking-wider">
                  {sig.type}
                </span>
                <span className="text-[11px] text-slate-400 flex items-center space-x-1">
                  <Calendar className="h-3 w-3" />
                  <span>{sig?.publishedAt ? new Date(sig.publishedAt).toLocaleDateString() : 'Recent'}</span>
                </span>
              </div>
              <h4 className="text-sm font-bold text-slate-900 mb-1">{sig.title}</h4>
              <p className="text-xs text-slate-600 mb-2 leading-relaxed">{sig.summary}</p>
              {sig.excerptQuote && (
                <div className="p-2.5 rounded-xl bg-white border-l-2 border-blue-600 text-[11px] text-slate-700 italic mb-2 shadow-xs">
                  &ldquo;{sig.excerptQuote}&rdquo;
                </div>
              )}
              <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                <span>Source: {sig.publisher}</span>
                <a
                  href={sig.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sky-600 hover:text-sky-700 font-semibold flex items-center space-x-1"
                >
                  <span>Read Article</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 6. Generated outreach draft */}
      {scores.suggestedColdEmail && (
        <div className="p-6 rounded-3xl bg-gradient-to-br from-white via-sky-50/40 to-blue-50/30 border border-sky-200 shadow-hero">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center space-x-2.5">
              <div className="p-2 rounded-xl bg-sky-100 text-blue-600">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Evidence-Grounded Outreach Draft
                </h3>
                <span className="text-[11px] text-sky-700 font-medium">
                  Generated recommendation · review before sending
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {primaryEmailAddr && (
                <a
                  href={buildMailtoHref({
                    to: primaryEmailAddr,
                    subject: scores.suggestedColdEmail?.subject,
                    hook: scores.suggestedColdEmail?.hook,
                    body: scores.suggestedColdEmail?.body,
                    callToAction: scores.suggestedColdEmail?.callToAction,
                    companyName: company.name,
                  })}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-md shadow-indigo-500/20 transition-all"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Email {primaryEmailContact?.fullName?.split(' ')[0] || 'Contact'}</span>
                </a>
              )}
              <button
                onClick={() =>
                  copyToClipboard(
                    `Subject: ${scores.suggestedColdEmail?.subject}\n\n${scores.suggestedColdEmail?.body}\n\n${scores.suggestedColdEmail?.callToAction}`,
                    'pitch'
                  )
                }
                className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-600 hover:from-blue-700 hover:to-sky-700 text-white text-xs font-semibold shadow-md shadow-blue-500/20 transition-all"
              >
                {copiedPitch ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedPitch ? 'Copied Pitch!' : 'Copy Draft'}</span>
              </button>
            </div>
          </div>

          <div className="p-4 sm:p-5 rounded-2xl bg-white border border-sky-100 shadow-sm text-xs space-y-3 font-sans">
            <div className="pb-2 border-b border-slate-100">
              <span className="text-slate-400 font-medium">Subject:{' '}</span>
              <span className="text-slate-900 font-bold">{scores.suggestedColdEmail.subject}</span>
            </div>

            <div className="text-slate-700 whitespace-pre-wrap leading-relaxed">
              {rawBody}
            </div>

            <div className="pt-2 border-t border-slate-100 text-blue-600 font-bold">
              {scores.suggestedColdEmail.callToAction}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
