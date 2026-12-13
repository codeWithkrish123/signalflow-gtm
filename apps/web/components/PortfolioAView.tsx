'use client';

import React, { useState, useEffect } from 'react';
import {
  Building2,
  Globe,
  MapPin,
  Users,
  CheckCircle2,
  Sparkles,
  Edit3,
  Layers,
  ArrowRight,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Plus,
  Loader2,
  Bot,
  Mail,
  ExternalLink,
} from 'lucide-react';
import { buildByokPromptFromStatus, parseByokGateResponse, type ByokGatePrompt } from '@/lib/byokGate';
import { CompanyLogo } from '@/components/CompanyLogo';
import { isSafeHttpUrl } from '@/lib/outreachMail';

interface PortfolioAViewProps {
  portfolio: any;
  onUpdatePortfolio: (updated: any) => Promise<void>;
  onResetPortfolio?: () => Promise<void>;
  onOnboardingComplete?: () => Promise<void> | void;
  onGoToIcp: () => void;
  onRequireByok?: (gate?: ByokGatePrompt) => void;
  byokStatus?: any;
  isLoading?: boolean;
}

export const PortfolioAView: React.FC<PortfolioAViewProps> = ({
  portfolio,
  onUpdatePortfolio,
  onResetPortfolio,
  onOnboardingComplete,
  onGoToIcp,
  onRequireByok,
  byokStatus,
  isLoading,
}) => {
  // Modal states
  const [isEditing, setIsEditing] = useState(false);
  const [isSwitchingCompany, setIsSwitchingCompany] = useState(false);

  // Switch / Onboard form state
  const [onboardName, setOnboardName] = useState('');
  const [onboardDomain, setOnboardDomain] = useState('');
  const [onboardDesc, setOnboardDesc] = useState('');
  const [isOnboarding, setIsOnboarding] = useState(false);
  const [onboardError, setOnboardError] = useState<string | null>(null);
  const [onboardWorkflow, setOnboardWorkflow] = useState<any | null>(null);

  // Edit details form state
  const [editFormData, setEditFormData] = useState({
    name: portfolio?.name || '',
    domain: portfolio?.domain || '',
    description: portfolio?.description || '',
    industry: portfolio?.industry || '',
    employeeCount: portfolio?.employee_count?.toString() || '',
  });

  // Keep edit form synchronized with incoming portfolio
  useEffect(() => {
    if (portfolio) {
      setEditFormData({
        name: portfolio.name || '',
        domain: portfolio.domain || '',
        description: portfolio.description || '',
        industry: portfolio.industry || '',
        employeeCount: portfolio.employee_count?.toString() || '',
      });
    }
  }, [portfolio]);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!portfolio) return;
    await onUpdatePortfolio({
      ...portfolio,
      name: editFormData.name,
      domain: editFormData.domain,
      description: editFormData.description,
      industry: editFormData.industry || undefined,
      employee_count: editFormData.employeeCount.trim() ? Number(editFormData.employeeCount) : undefined,
    });
    setIsEditing(false);
  };

  const pollWorkflowUntilFinished = async (runId: string): Promise<any> => {
    for (let attempt = 0; attempt < 160; attempt += 1) {
      await new Promise((r) => setTimeout(r, 1800));
      const wfRes = await fetch(`/api/proxy/workflows/${encodeURIComponent(runId)}`);
      if (!wfRes.ok) {
        throw new Error(`Research polling failed (HTTP ${wfRes.status})`);
      }
      const wfData = await wfRes.json();
      setOnboardWorkflow(wfData);

      if (wfData.status === 'COMPLETED') {
        return wfData.portfolio || null;
      }
      if (wfData.status === 'FAILED' || wfData.status === 'BLOCKED') {
        if (wfData.portfolio && onOnboardingComplete) {
          void onOnboardingComplete();
        }
        throw new Error(
          wfData.error_message ||
            `Agent research ended with status ${wfData.status}. You can retry directly from the failed stage.`
        );
      }
    }
    throw new Error('Company research polling timed out. Check Agent Health Center for live status.');
  };

  const finalizeOnboardingSuccess = async (finalPortfolio: any) => {
    if (onOnboardingComplete) {
      await onOnboardingComplete();
    } else if (finalPortfolio) {
      await onUpdatePortfolio(finalPortfolio);
    }

    setIsSwitchingCompany(false);
    setOnboardWorkflow(null);
    setOnboardName('');
    setOnboardDomain('');
    setOnboardDesc('');
  };

  const handleOnboardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onboardDomain.trim() || !onboardName.trim()) return;

    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setOnboardError(preGate.missingDetails.join(' '));
      onRequireByok?.(preGate);
      return;
    }

    setIsOnboarding(true);
    setOnboardError(null);
    setOnboardWorkflow(null);

    const cleanDomain = onboardDomain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const cleanName = onboardName.trim();

    try {
      const res = await fetch('/api/proxy/portfolio/user-company', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          domain: cleanDomain,
          productDescription: onboardDesc.trim() || undefined,
          async: true,
        }),
      });

      const gate = await parseByokGateResponse(res);
      if (gate) {
        setOnboardError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to start company research');
      }

      const startData = await res.json();
      let finalPortfolio = startData.portfolio;

      if (startData.workflow?.id && startData.workflow.status !== 'COMPLETED') {
        setOnboardWorkflow(startData.workflow);
        finalPortfolio = (await pollWorkflowUntilFinished(startData.workflow.id)) || finalPortfolio;
      }

      await finalizeOnboardingSuccess(finalPortfolio);
    } catch (err: any) {
      setOnboardError(err.message || 'Onboarding error');
    } finally {
      setIsOnboarding(false);
    }
  };

  const handleRetryWorkflow = async () => {
    const runId = onboardWorkflow?.id;
    if (!runId || isOnboarding) return;

    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setOnboardError(preGate.missingDetails.join(' '));
      onRequireByok?.(preGate);
      return;
    }

    setIsOnboarding(true);
    setOnboardError(null);
    try {
      const res = await fetch(`/api/proxy/workflows/${encodeURIComponent(runId)}/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ async: true }),
      });

      const gate = await parseByokGateResponse(res);
      if (gate) {
        setOnboardError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `Retry failed (HTTP ${res.status})`);
      }

      const retryData = await res.json();
      if (retryData.workflow) {
        setOnboardWorkflow(retryData.workflow);
      }
      let finalPortfolio = retryData.portfolio || null;
      if (retryData.workflow?.status !== 'COMPLETED') {
        finalPortfolio = (await pollWorkflowUntilFinished(runId)) || finalPortfolio;
      }
      await finalizeOnboardingSuccess(finalPortfolio);
    } catch (err: any) {
      setOnboardError(err.message || 'Could not retry failed stage');
    } finally {
      setIsOnboarding(false);
    }
  };

  if (isLoading && !portfolio) {
    return (
      <div className="flex flex-col items-center justify-center p-16 text-slate-500">
        <RefreshCw className="h-8 w-8 animate-spin text-sky-500 mb-3" />
        <p className="font-semibold text-sm">Loading company profile...</p>
      </div>
    );
  }

  const providerData = portfolio?.target_market?.providerData;
  const synthesizedByGuilds =
    portfolio?.target_market?.synthesizedBy === 'guilds-3-agent-pipeline' ||
    Boolean(portfolio?.target_market?.workflowRunId);
  const unifiedContacts: any[] = (() => {
    const raw =
      providerData?.contacts ||
      [...(providerData?.apolloContacts || []), ...(providerData?.hunterContacts || [])];
    const map = new Map<string, any>();
    for (const c of raw) {
      const email = c.contactPoints?.[0]?.value?.toLowerCase();
      const key = email || `${c.fullName || ''}:${c.title || ''}`;
      if (!map.has(key)) map.set(key, c);
    }
    return Array.from(map.values());
  })();
  const diagnostics = providerData?.providerDiagnostics || {};
  const resolvedPortfolioLogo =
    portfolio?.logo_url || providerData?.companyLinks?.logoUrl || providerData?.companyLogoUrl || null;
  const companyLinkedinUrl = isSafeHttpUrl(
    providerData?.companyLinks?.linkedinUrl || providerData?.apolloOrg?.linkedin_url
  );
  const companyTwitterUrl = isSafeHttpUrl(
    providerData?.companyLinks?.twitterUrl || providerData?.apolloOrg?.twitter_url
  );

  return (
    <div className="space-y-6 animate-fadeIn pb-16 max-w-7xl mx-auto">
      {/* 1. ACTIVE PORTFOLIO A PROFILE OVERVIEW (NORMAL CLEAN VIEW) */}
      {portfolio ? (
        <div className="space-y-6">
          {/* Header Card */}
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 sm:p-8 relative overflow-hidden">
            <div className="absolute top-0 right-0 w-96 h-96 bg-gradient-to-bl from-sky-100/60 via-blue-50/20 to-transparent rounded-full -mr-20 -mt-20 pointer-events-none" />

            <div className="flex flex-col md:flex-row md:items-start justify-between gap-6 relative z-10">
              <div className="flex items-start space-x-5">
                <CompanyLogo
                  name={portfolio.name}
                  domain={portfolio.domain}
                  logoUrl={resolvedPortfolioLogo}
                  size="lg"
                />
                <div>
                  <div className="flex items-center space-x-3 flex-wrap gap-y-1">
                    <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                      {portfolio.name}
                    </h1>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center">
                      <CheckCircle2 className="h-3 w-3 mr-1" /> Portfolio A (Your Company)
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                      {portfolio.status || 'ACTIVE'}
                    </span>
                    {synthesizedByGuilds && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center">
                        <Bot className="h-3 w-3 mr-1" /> Researched by Guilds Agents
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-4 mt-2 text-xs text-slate-500">
                    <a
                      href={`https://${portfolio.domain}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center hover:text-sky-600 transition-colors"
                    >
                      <Globe className="h-3.5 w-3.5 mr-1 text-slate-400" />
                      {portfolio.domain}
                    </a>
                    <span className="flex items-center">
                      <Building2 className="h-3.5 w-3.5 mr-1 text-slate-400" />
                      {portfolio.industry || 'Industry not reported'}
                    </span>
                    <span className="flex items-center">
                      <Users className="h-3.5 w-3.5 mr-1 text-slate-400" />
                      {portfolio.employee_count
                        ? `${portfolio.employee_count.toLocaleString()} employees`
                        : portfolio.employee_range || 'Employee count not reported'}
                    </span>
                    <span className="flex items-center">
                      <MapPin className="h-3.5 w-3.5 mr-1 text-slate-400" />
                      {[portfolio.city, portfolio.country].filter(Boolean).join(', ') || 'Headquarters not reported'}
                    </span>
                    {companyLinkedinUrl && (
                      <a
                        href={companyLinkedinUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-semibold hover:bg-blue-100"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>LinkedIn</span>
                      </a>
                    )}
                    {companyTwitterUrl && (
                      <a
                        href={companyTwitterUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 font-semibold hover:bg-slate-200"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>X / Twitter</span>
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {/* Action Buttons on Right */}
              <div className="flex flex-col sm:items-end space-y-3 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setOnboardName(portfolio.name || '');
                      setOnboardDomain(portfolio.domain || '');
                      setOnboardDesc(portfolio.description || '');
                      setOnboardError(null);
                      setOnboardWorkflow(null);
                      setIsSwitchingCompany(true);
                    }}
                    className="flex items-center space-x-1.5 px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-semibold transition-all shadow-xs"
                    title="Re-run Guilds agent & API research on this company"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-indigo-600" />
                    <span>Re-Research with Agents</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setOnboardName('');
                      setOnboardDomain('');
                      setOnboardDesc('');
                      setOnboardError(null);
                      setOnboardWorkflow(null);
                      setIsSwitchingCompany(true);
                    }}
                    className="flex items-center space-x-1.5 px-3.5 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-xs font-semibold transition-all shadow-xs"
                    title="Profile or switch company"
                  >
                    <Plus className="h-3.5 w-3.5 text-sky-600" />
                    <span>Switch / Onboard Company</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="flex items-center space-x-1.5 px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 transition-all shadow-xs"
                  >
                    <Edit3 className="h-3.5 w-3.5 text-slate-500" />
                    <span>Edit Details</span>
                  </button>

                  {onResetPortfolio && (
                    <button
                      type="button"
                      onClick={onResetPortfolio}
                      className="flex items-center space-x-1 px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-medium text-rose-600 transition-all shadow-xs"
                      title="Reset company portfolio"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-rose-500" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onGoToIcp}
                  className="flex items-center space-x-2 px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 hover:from-blue-700 hover:to-sky-600 text-white text-xs font-semibold shadow-md shadow-sky-500/20 transition-all w-fit"
                >
                  <span>View Derived ICP</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-6 pt-5 border-t border-slate-100 text-sm text-slate-600 leading-relaxed max-w-4xl">
              {portfolio.description || 'Company description not reported.'}
            </div>
          </div>

          {portfolio.target_market?.profileWarnings?.length > 0 && (
            <section className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-1">
              <h3 className="text-xs font-semibold text-amber-900">Provider coverage notice</h3>
              {portfolio.target_market.profileWarnings.map((warning: string, index: number) => (
                <p key={index} className="text-xs text-amber-800">{warning}</p>
              ))}
            </section>
          )}

          {providerData && (
            <section className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Contacts, Search Signals &amp; Observed Tech Stack
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Enriched via {providerData.companyDataSource === 'apollo' ? 'Apollo + Live Web' : 'Live Web, DNS, Firecrawl, Search'}
                    {providerData.hunterPattern ? ` · Domain email pattern: ${providerData.hunterPattern}` : ''}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 text-sky-600" />
                      <span>Team Contacts (Apollo &amp; Hunter)</span>
                    </h4>
                    <span className="text-[10px] font-semibold text-slate-500">
                      {unifiedContacts.length} found
                    </span>
                  </div>
                  {unifiedContacts.length > 0 ? (
                    unifiedContacts.map((contact: any, index: number) => (
                      <div key={contact.id || index} className="text-xs border-t border-slate-200 pt-2 first:border-0 first:pt-0">
                        <p className="font-semibold text-slate-800">{contact.fullName}</p>
                        <p className="text-slate-500">{contact.title || 'Title not reported'}</p>
                        {(contact.contactPoints || []).map((point: any, pointIndex: number) => (
                          <p key={`${point.type}-${pointIndex}`} className="text-slate-600 mt-0.5 flex items-center justify-between gap-1">
                            <span className="font-mono text-[11px] truncate">{point.value}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase ${
                                point.verificationStatus === 'verified'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-amber-100 text-amber-700'
                              }`}
                            >
                              {point.verificationStatus}
                            </span>
                          </p>
                        ))}
                      </div>
                    ))
                  ) : (
                    <div className="text-xs text-slate-500 space-y-1.5">
                      <p>No direct contacts retrieved from configured APIs.</p>
                      {(diagnostics.apolloPeople?.error || diagnostics.hunter?.error) && (
                        <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800 space-y-0.5">
                          {diagnostics.apolloPeople?.error && <p>Apollo: {diagnostics.apolloPeople.error}</p>}
                          {diagnostics.hunter?.error && <p>Hunter.io: {diagnostics.hunter.error}</p>}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                  <h4 className="text-xs font-bold text-slate-800">Verified Search Signals</h4>
                  {providerData.searchSignals?.length ? (
                    providerData.searchSignals.map((signal: any, index: number) => (
                      <article key={signal.id || `${signal.sourceUrl}-${index}`} className="text-xs border-t border-slate-200 pt-2 first:border-0 first:pt-0">
                        <a href={signal.sourceUrl} target="_blank" rel="noreferrer" className="font-semibold text-sky-700 hover:underline">
                          {signal.title}
                        </a>
                        <p className="text-slate-500 mt-1">{signal.summary}</p>
                        <p className="text-[10px] text-slate-400 mt-1">{signal.publisher || 'Source'}</p>
                      </article>
                    ))
                  ) : (
                    <p className="text-xs text-slate-500">No external news signals returned by search providers.</p>
                  )}
                </div>

                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                  <h4 className="text-xs font-bold text-slate-800">Observed Technologies</h4>
                  {providerData.observedTechnologies?.length ? (
                    providerData.observedTechnologies.map((technology: any, index: number) => (
                      <div key={`${technology.name}-${index}`} className="text-xs border-t border-slate-200 pt-2 first:border-0 first:pt-0">
                        <p className="font-semibold text-slate-700">{technology.name}</p>
                        <p className="text-slate-500">{technology.detectedVia || 'Observed'}</p>
                        {technology.evidence && <p className="text-slate-500 mt-1">{technology.evidence}</p>}
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-slate-500">No technologies were detected via DNS, HTTP, or Firecrawl.</p>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 2. Products & Customer Pains Grids */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Products & Features */}
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <Layers className="h-4 w-4 text-sky-600" />
                  <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                    Suggested Product Capabilities
                  </h3>
                </div>
                <span className="text-[11px] font-medium text-slate-400">
                  {portfolio.products_summary?.length || 0} Suggestions
                </span>
              </div>

              <div className="space-y-3">
                {(portfolio.products_summary || []).map((prod: any, idx: number) => (
                  <div
                    key={idx}
                    className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/70 hover:border-sky-300 transition-all space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-slate-900">{prod.name}</h4>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-sky-50 text-sky-700 border border-sky-200">
                        {prod.category}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{prod.description}</p>
                    {prod.keyIntegrations && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {prod.keyIntegrations.map((tech: string, tIdx: number) => (
                          <span
                            key={tIdx}
                            className="px-2 py-0.5 rounded-lg text-[10px] font-mono bg-white border border-slate-200 text-slate-700 shadow-2xs"
                          >
                            {tech}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {(!portfolio.products_summary || portfolio.products_summary.length === 0) && (
                  <p className="text-xs text-slate-500">No product capabilities were identified from the available sources.</p>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Suggestions derived from available website and user-provided information; review before treating them as company facts.
              </p>
            </div>

            {/* Customer Pains Solved & Target Market */}
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                    Suggested Customer Pains & Value Proposition
                  </h3>
                </div>
                <span className="text-[11px] font-medium text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 font-semibold">
                  Inferred suggestions
                </span>
              </div>

              <div className="space-y-3">
                {(portfolio.customer_pains_solved || []).map((item: any, idx: number) => (
                  <div
                    key={idx}
                    className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/70 space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900 flex items-center">
                        <span className="h-1.5 w-1.5 rounded-full bg-rose-500 mr-2 shrink-0" />
                        {item.pain}
                      </span>
                      <span className="text-[10px] font-medium text-slate-500">
                        {item.targetBuyer ? `Suggested buyer: ${item.targetBuyer}` : ''}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 pl-3.5 leading-relaxed">{item.symptom}</p>
                  </div>
                ))}
                {(!portfolio.customer_pains_solved || portfolio.customer_pains_solved.length === 0) && (
                  <p className="text-xs text-slate-500">No customer pain hypotheses are available.</p>
                )}
              </div>

              {/* Value Propositions */}
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <h4 className="text-xs font-semibold text-slate-700">Commercial Differentiators:</h4>
                <ul className="space-y-1.5 text-xs text-slate-600">
                  {(portfolio.value_propositions || []).map((vp: string, idx: number) => (
                    <li key={idx} className="flex items-start">
                      <CheckCircle2 className="h-3.5 w-3.5 text-sky-500 mr-2 shrink-0 mt-0.5" />
                      <span>{vp}</span>
                    </li>
                  ))}
                  {(!portfolio.value_propositions || portfolio.value_propositions.length === 0) && (
                    <li className="text-xs text-slate-500">No value proposition suggestions are available.</li>
                  )}
                </ul>
              </div>
            </div>
          </div>

          {/* 3. Verified Facts & Evidence Provenance */}
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 space-y-3">
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="h-4 w-4 text-blue-600" />
              <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                Evidence Provenance & Fact Integrity
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Facts show the source used to obtain each item. Strategy suggestions are displayed separately and are not verified facts.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
              {(portfolio.verified_facts || []).map((vf: any, idx: number) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/70 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800">{vf.source}</span>
                    <span className={`px-1.5 py-0.2 rounded text-[10px] font-semibold ${vf.isVerified ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                      {vf.isVerified ? 'Verified' : 'Unverified'}
                    </span>
                  </div>
                  <p className="text-slate-600 text-[11px] leading-relaxed">{vf.fact}</p>
                </div>
              ))}
              {(!portfolio.verified_facts || portfolio.verified_facts.length === 0) && (
                <p className="text-xs text-slate-500">No verified facts were returned by the available sources.</p>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Empty State */
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-12 text-center space-y-4">
          <div className="h-14 w-14 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center mx-auto">
            <Building2 className="h-7 w-7" />
          </div>
          <h3 className="text-base font-bold text-slate-900">No Company Profile Established</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Click &ldquo;Switch / Onboard Company&rdquo; to establish your baseline company portfolio and derive your ICP strategy.
          </p>
          <button
            type="button"
            onClick={() => setIsSwitchingCompany(true)}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-md shadow-blue-500/20"
          >
            Onboard Your Company
          </button>
        </div>
      )}

      {/* Switch / Onboard Modal */}
      {isSwitchingCompany && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 sm:p-7 space-y-5 animate-fadeIn">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3">
                {onboardDomain.trim() ? (
                  <CompanyLogo
                    name={onboardName || onboardDomain}
                    domain={onboardDomain}
                    logoUrl={
                      onboardWorkflow?.portfolio?.logo_url ||
                      onboardWorkflow?.portfolio?.target_market?.providerData?.companyLogoUrl
                    }
                    size="md"
                  />
                ) : (
                  <div className="h-10 w-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
                    <Building2 className="h-5 w-5" />
                  </div>
                )}
                <div>
                  <h3 className="text-base font-bold text-slate-900">Switch / Onboard Company</h3>
                  <p className="text-xs text-slate-500">Profile your company and derive your ICP strategy.</p>
                </div>
              </div>

              {/* Quick Fill Chips */}
              <div className="hidden sm:flex items-center space-x-1.5">
                {[
                  { name: 'OpenAI', domain: 'openai.com' },
                  { name: 'Claude', domain: 'claude.ai' },
                  { name: 'Stripe', domain: 'stripe.com' },
                  { name: 'Linear', domain: 'linear.app' },
                ].map((item) => (
                  <button
                    key={item.domain}
                    type="button"
                    onClick={() => {
                      setOnboardName(item.name);
                      setOnboardDomain(item.domain);
                    }}
                    className="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition-all"
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            </div>

            {onboardError && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start space-x-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
                <span className="break-words max-h-36 overflow-y-auto leading-relaxed">{onboardError}</span>
              </div>
            )}

            <form onSubmit={handleOnboardSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Company Name</label>
                <input
                  type="text"
                  value={onboardName}
                  onChange={(e) => setOnboardName(e.target.value)}
                  placeholder="e.g. OpenAI, Stripe, Claude"
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Company Domain</label>
                <div className="relative">
                  <Globe className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={onboardDomain}
                    onChange={(e) => setOnboardDomain(e.target.value)}
                    placeholder="e.g. openai.com, stripe.com, claude.ai"
                    className="w-full pl-10 pr-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Product Description & Value Offering (Optional)
                </label>
                <textarea
                  rows={2}
                  value={onboardDesc}
                  onChange={(e) => setOnboardDesc(e.target.value)}
                  placeholder="Describe what your product does and who buys it..."
                  className="w-full px-3.5 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
                />
              </div>

              {onboardWorkflow && (
                <div className="p-4 rounded-2xl bg-sky-50/70 border border-sky-200 space-y-2.5 animate-fadeIn">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Bot className="h-4 w-4 text-sky-600" />
                      <span>Live Guilds &amp; API Research Pipeline</span>
                    </span>
                    <span className="text-[10px] font-mono text-sky-700">{onboardWorkflow.current_stage}</span>
                  </div>
                  <div className="space-y-1.5">
                    {(onboardWorkflow.stages || []).map((st: any) => (
                      <div key={st.stage} className="flex items-center justify-between text-xs bg-white rounded-xl px-3 py-2 border border-slate-200/80">
                        <div className="flex items-center gap-2">
                          {st.status === 'COMPLETED' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          ) : st.status === 'RUNNING' ? (
                            <Loader2 className="h-3.5 w-3.5 text-sky-600 animate-spin shrink-0" />
                          ) : st.status === 'FAILED' || st.status === 'BLOCKED' ? (
                            <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                          ) : (
                            <span className="h-2.5 w-2.5 rounded-full bg-slate-200 shrink-0" />
                          )}
                          <span className="font-semibold text-slate-800">{st.agentName}</span>
                          <span className="text-[10px] text-slate-400">({st.stage})</span>
                        </div>
                        <span
                          className={`text-[10px] font-semibold ${
                            st.status === 'COMPLETED'
                              ? 'text-emerald-700'
                              : st.status === 'FAILED' || st.status === 'BLOCKED'
                                ? 'text-rose-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {st.status}
                        </span>
                      </div>
                    ))}
                  </div>
                  {(onboardWorkflow.status === 'FAILED' || onboardWorkflow.status === 'BLOCKED') && !isOnboarding ? (
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <p className="text-[11px] text-slate-600">
                        Completed stages are preserved. Resume directly from the failed stage without restarting.
                      </p>
                      <button
                        type="button"
                        onClick={handleRetryWorkflow}
                        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold transition-colors"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Retry Failed Stage</span>
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Collecting live web, Hunter/Apollo, Tavily, Firecrawl &amp; DNS intelligence and filling all My Company cards once verified.
                    </p>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end space-x-3 pt-2">
                <button
                  type="button"
                  disabled={isOnboarding}
                  onClick={() => {
                    setIsSwitchingCompany(false);
                    setOnboardWorkflow(null);
                    setOnboardError(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isOnboarding || !onboardDomain.trim()}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-600 hover:from-blue-500 hover:to-sky-500 text-white font-semibold text-xs transition-all shadow-md shadow-blue-500/20 flex items-center space-x-2 disabled:opacity-50"
                >
                  {isOnboarding ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Researching via Guilds Agents...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      <span>Research &amp; Populate Company</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Details Modal */}
      {isEditing && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 animate-fadeIn">
            <h3 className="text-base font-bold text-slate-900">Edit Company Portfolio</h3>
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Company Name</label>
                <input
                  type="text"
                  value={editFormData.name}
                  onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Domain</label>
                <input
                  type="text"
                  value={editFormData.domain}
                  onChange={(e) => setEditFormData({ ...editFormData, domain: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Product Description</label>
                <textarea
                  rows={3}
                  value={editFormData.description}
                  onChange={(e) => setEditFormData({ ...editFormData, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
                  <input
                    type="text"
                    value={editFormData.industry}
                    onChange={(e) => setEditFormData({ ...editFormData, industry: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Employee Count</label>
                  <input
                    type="number"
                    value={editFormData.employeeCount}
                    onChange={(e) => setEditFormData({ ...editFormData, employeeCount: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end space-x-3 pt-3">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-xs font-semibold text-white shadow-xs"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
