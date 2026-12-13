'use client';

import React, { useState, useEffect } from 'react';
import {
  Bot,
  Sparkles,
  ExternalLink,
  ShieldCheck,
  Cpu,
  Layers,
  Activity,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Play,
  Terminal,
  Lock,
  Globe,
  Database,
  Eye,
  Loader2,
  Server,
  Building2,
  Users,
  MapPin,
  Mail,
  Check,
  TrendingUp,
  Send,
} from 'lucide-react';
import { Dossier } from '@signalflow/shared';
import { DossierView } from '@/components/DossierView';
import { GuildsRunActivityPanel, type LatestGuildsActivityPayload } from '@/components/GuildsRunActivityPanel';
import { buildByokPromptFromStatus, parseByokGateResponse, type ByokGatePrompt } from '@/lib/byokGate';
import { CompanyLogo } from '@/components/CompanyLogo';
import { buildMailtoHref } from '@/lib/outreachMail';

interface AgentWorkspaceViewProps {
  userCompany?: any;
  activeIcp?: any;
  onSelectDossier?: (dossier: Dossier) => void;
  onUpdatePortfolio?: (portfolio: any) => Promise<void> | void;
  onUpdateIcp?: (icp: any) => Promise<void> | void;
  onGoToIcp?: () => void;
  onRequireByok?: (gate?: ByokGatePrompt) => void;
  byokStatus?: any;
}

interface GuildAgent {
  id: string;
  name: string;
  role: string;
  description: string;
  mcpTools: string[];
  status: 'ACTIVE' | 'IDLE' | 'BUSY';
  badgeColor: string;
  iconName: string;
}

const GTM_GUILD_AGENTS: GuildAgent[] = [
  {
    id: 'agent_scout',
    name: 'GTM Scout',
    role: 'Lead Research Orchestrator',
    description: 'Interprets user prompt, identifies target ICP criteria, plans multi-stage research, and enforces credit budgets.',
    mcpTools: ['search_companies', 'get_company_profile', 'get_research_job_status', 'get_provider_usage_budget'],
    status: 'ACTIVE',
    badgeColor: 'from-blue-500 to-sky-600',
    iconName: 'Sparkles',
  },
  {
    id: 'agent_researcher',
    name: 'Company Intelligence Researcher',
    role: 'Technographics & News Auditor',
    description: 'Probes DNS MX/TXT records, inspects HTTP web headers, and aggregates real-time company news and funding events.',
    mcpTools: ['get_company_profile', 'research_company', 'search_company_news', 'get_company_buying_signals', 'get_technology_observations'],
    status: 'ACTIVE',
    badgeColor: 'from-indigo-500 to-purple-600',
    iconName: 'Cpu',
  },
  {
    id: 'agent_contact',
    name: 'Decision-Maker Finder',
    role: 'Executive Contact & Email Verifier',
    description: 'Discovers verified CTO, VP Engineering, and Head of Data stakeholders and verifies MX deliverability without sending emails.',
    mcpTools: ['search_decision_makers', 'find_business_email', 'verify_business_email', 'get_contact_profile'],
    status: 'ACTIVE',
    badgeColor: 'from-emerald-500 to-teal-600',
    iconName: 'ShieldCheck',
  },
  {
    id: 'agent_reviewer',
    name: 'Evidence Reviewer',
    role: 'Adversarial Auditor & Fact Checker',
    description: 'Audits evidence provenance, rejects prompt injections, eliminates duplicate claims, and synthesizes cold outreach briefs.',
    mcpTools: ['get_company_evidence', 'verify_business_email', 'get_provider_usage_budget'],
    status: 'ACTIVE',
    badgeColor: 'from-amber-500 to-orange-600',
    iconName: 'CheckCircle2',
  },
];

interface AgentStepState {
  agentName: string;
  role: string;
  action: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED';
}

export const AgentWorkspaceView: React.FC<AgentWorkspaceViewProps> = ({
  userCompany,
  activeIcp,
  onSelectDossier,
  onUpdatePortfolio,
  onUpdateIcp,
  onGoToIcp,
  onRequireByok,
  byokStatus,
}) => {
  const [guildsOnline, setGuildsOnline] = useState<boolean | null>(null);
  const [runtimeDirectByok, setRuntimeDirectByok] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const effectiveDirectByok = Boolean(
    byokStatus?.directByokActive ||
      byokStatus?.llmRuntimeMode === 'direct_byok' ||
      byokStatus?.guildsIntegrationEnabled === false ||
      runtimeDirectByok
  );
  const [activeTab, setActiveTab] = useState<'control' | 'agents' | 'tools' | 'embed'>('control');

  // Research form state
  const [targetQuery, setTargetQuery] = useState('');
  const [researchMode, setResearchMode] = useState<'prospect' | 'my-company'>('prospect');
  const [isDispatching, setIsDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  // Progress through the provider-backed research workflow
  const [agentSteps, setAgentSteps] = useState<AgentStepState[]>([
    {
      agentName: 'gtm-scout',
      role: 'Lead Research Orchestrator',
      action: 'Validates target scope, safety boundary & enforces credit budgets',
      status: 'PENDING',
    },
    {
      agentName: 'firmographic-analyst',
      role: 'Technographics & Network Auditor',
      action: 'Probes DNS MX/TXT records and inspects HTTP web response headers',
      status: 'PENDING',
    },
    {
      agentName: 'buying-signal-tracker',
      role: 'Market & Persona Analyst',
      action: 'Maps customer pain points, target buyer personas & verifies emails',
      status: 'PENDING',
    },
    {
      agentName: 'dossier-architect',
      role: 'Synthesis & Fact Auditor',
      action: 'Scores ICP fit, compiles verified evidence provenance & synthesizes brief',
      status: 'PENDING',
    },
  ]);

  // The rich result returned from the 4 agents
  const [agentResult, setAgentResult] = useState<any | null>(null);
  const [activeDossier, setActiveDossier] = useState<Dossier | null>(null);
  const [activeGuildsJobId, setActiveGuildsJobId] = useState<string | null>(null);
  const [latestActivity, setLatestActivity] = useState<LatestGuildsActivityPayload | null>(null);
  const [isRefreshingActivity, setIsRefreshingActivity] = useState(false);

  const loadLatestActivity = async (silent = false) => {
    if (!silent) setIsRefreshingActivity(true);
    try {
      const res = await fetch('/api/proxy/agents/latest-run');
      if (res.ok) {
        const data: LatestGuildsActivityPayload = await res.json();
        setLatestActivity(data);
      }
    } catch {
      // Ignore background fetch failures
    } finally {
      if (!silent) setIsRefreshingActivity(false);
    }
  };

  useEffect(() => {
    if (agentResult?.mode !== 'my-company' || !userCompany) return;
    setAgentResult((current: any) => ({
      ...current,
      name: userCompany.name,
      domain: userCompany.domain,
      logoUrl: userCompany.logo_url || userCompany.target_market?.providerData?.companyLogoUrl || current?.logoUrl,
      industry: userCompany.industry,
      employeeCount: userCompany.employee_count,
      location: [userCompany.city, userCompany.country].filter(Boolean).join(', ') || 'Not reported',
      description: userCompany.description,
      products: userCompany.products_summary || [],
      pains: userCompany.customer_pains_solved || [],
      valueProps: userCompany.value_propositions || [],
      verifiedFacts: userCompany.verified_facts || [],
      guildsRun: userCompany.target_market?.guildsRun,
    }));
  }, [agentResult?.mode, userCompany]);

  useEffect(() => {
    if (!activeGuildsJobId || agentResult?.mode !== 'prospect') return;

    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const refreshGuildsRun = async () => {
      try {
        const response = await fetch(`/api/proxy/jobs/${activeGuildsJobId}`);
        if (!response.ok) {
          throw new Error(`Could not refresh Guilds run status (${response.status}).`);
        }

        const job = await response.json();
        if (cancelled) return;

        const guildsRun = job.guildsRun;
        setAgentResult((current: any) => (
          current?.mode === 'prospect'
            ? { ...current, guildsRun }
            : current
        ));

        const status = guildsRun?.status?.toLowerCase();
        if (status && ['completed', 'partial', 'failed', 'unavailable'].includes(status)) {
          setActiveGuildsJobId(null);
          return;
        }
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : 'Could not refresh Guilds run status.';
        console.error('[AgentWorkspaceView] Failed to refresh Guilds run:', error);
        setAgentResult((current: any) => (
          current?.mode === 'prospect' && current.guildsRun
            ? { ...current, guildsRun: { ...current.guildsRun, error: message } }
            : current
        ));
      }

      if (!cancelled) {
        timeoutId = setTimeout(refreshGuildsRun, 2_000);
      }
    };

    void refreshGuildsRun();
    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [activeGuildsJobId, agentResult?.mode]);

  const checkGuildsHealth = async () => {
    setIsChecking(true);
    try {
      await fetch('/api/proxy/credentials').catch(() => null);
      const res = await fetch('/api/orchestrator-health').catch(() => null);
      if (res && res.ok) {
        const data = await res.json().catch(() => null);
        setGuildsOnline(Boolean(data?.online));
        if (typeof data?.directByokActive === 'boolean') {
          setRuntimeDirectByok(data.directByokActive);
        }
      } else {
        setGuildsOnline(false);
      }
    } catch {
      setGuildsOnline(false);
    } finally {
      setIsChecking(false);
    }
  };

  useEffect(() => {
    checkGuildsHealth();
    void loadLatestActivity();
  }, []);

  const handleLaunchAgentMission = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!targetQuery.trim()) return;

    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setDispatchError(preGate.missingDetails.join(' '));
      onRequireByok?.(preGate);
      return;
    }

    setIsDispatching(true);
    setDispatchError(null);
    setAgentResult(null);
    setActiveDossier(null);
    setActiveGuildsJobId(null);

    const cleanInput = targetQuery.trim();
    const cleanDomain = cleanInput.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const cleanName = cleanDomain.split('.')[0].toUpperCase();

    // Reset steps to initial running state
    const runningSteps: AgentStepState[] = [
      {
        agentName: 'gtm-scout',
        role: 'Lead Research Orchestrator',
        action: `Initiating multi-agent mission for ${cleanName} (${cleanDomain}) in gtm-research-guild`,
        status: 'RUNNING',
      },
      {
        agentName: 'firmographic-analyst',
        role: 'Technographics & Network Auditor',
        action: `Probing DNS MX/TXT and web headers for ${cleanDomain}`,
        status: 'PENDING',
      },
      {
        agentName: 'buying-signal-tracker',
        role: 'Market & Persona Analyst',
        action: `Extracting commercial value propositions and buyer personas for ${cleanName}`,
        status: 'PENDING',
      },
      {
        agentName: 'dossier-architect',
        role: 'Synthesis & Fact Auditor',
        action: `Compiling verified intelligence and formulating dossier for ${cleanName}`,
        status: 'PENDING',
      },
    ];
    setAgentSteps([...runningSteps]);

    try {
      if (researchMode === 'my-company') {
        // Mode A: Audit as user company
        const res = await fetch('/api/proxy/portfolio/user-company', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: cleanName,
            domain: cleanDomain,
          }),
        });

        if (res.status === 412) {
          const gate = await parseByokGateResponse(res);
          if (gate) {
            onRequireByok?.(gate);
            throw new Error(gate.missingDetails.join(' '));
          }
        }
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.error || 'Failed to profile company with agents');
        }

        const data = await res.json();
        let port = data.portfolio;
        const suggestedIcp = data.suggestedIcp;
        setAgentResult({
          mode: 'my-company',
          name: port.name,
          domain: port.domain,
          logoUrl: port.logo_url || port.target_market?.providerData?.companyLogoUrl,
          industry: port.industry,
          employeeCount: port.employee_count,
          location: [port.city, port.country].filter(Boolean).join(', ') || 'Not reported',
          description: port.description,
          products: port.products_summary || [],
          pains: port.customer_pains_solved || [],
          valueProps: port.value_propositions || [],
          verifiedFacts: port.verified_facts || [],
          guildsRun: port.target_market?.guildsRun,
          suggestedIcp,
        });

        if (onUpdatePortfolio && port) {
          await onUpdatePortfolio(port);
        }
        if (onUpdateIcp && suggestedIcp) {
          await onUpdateIcp(suggestedIcp);
        }
      } else {
        // Mode B: Prospect Intelligence & ICP Scoring
        const enrichRes = await fetch('/api/proxy/enrich', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            domain: cleanDomain,
            icp: activeIcp || {},
          }),
        });

        const gate = await parseByokGateResponse(enrichRes);
        if (gate) {
          onRequireByok?.(gate);
          throw new Error(gate.missingDetails.join(' '));
        }
        if (!enrichRes.ok) {
          const errJson = await enrichRes.json().catch(() => ({}));
          throw new Error(errJson.error || 'Failed to dispatch enrichment mission');
        }

        const enrichData = await enrichRes.json();
        const jobId = enrichData.jobId;
        setActiveGuildsJobId(jobId);

        // Wait for the provider-backed dossier; Guilds responses continue refreshing independently.
        let finishedDossier: Dossier | null = null;
        let guildsRun: {
          guildName?: string;
          status?: 'pending' | 'active' | 'completed' | 'partial' | 'failed' | 'unavailable';
          response?: string;
          error?: string;
          agents?: Array<{
            agentName: string;
            agentId?: string;
            runId?: string;
            status: 'pending' | 'active' | 'completed' | 'failed' | 'unavailable';
            response?: string;
            error?: string;
          }>;
        } | undefined;
        const deadline = Date.now() + 180_000;
        let jobStatus: string | undefined;

        while (Date.now() < deadline) {
          const checkRes = await fetch(`/api/proxy/jobs/${jobId}`);
          if (!checkRes.ok) {
            throw new Error(`Could not retrieve research job (${checkRes.status}).`);
          }

          const jobData = await checkRes.json();
          jobStatus = jobData.status;
          guildsRun = jobData.guildsRun;
          if (jobData.result) finishedDossier = jobData.result;

          const stepByStatus: Record<string, number> = {
            INIT: 0,
            DNS_AND_FINGERPRINT: 1,
            LEAD_CONTACTS: 2,
            SEARCH_AND_NEWS: 3,
            FIRECRAWL_SCRAPE: 3,
            INTENT_SCORING: 3,
            COMPLETED: 4,
          };
          const currentStep = stepByStatus[jobData.currentStep] ?? 0;
          setAgentSteps((prev) =>
            prev.map((step, index) => ({
              ...step,
              status: index < currentStep
                ? 'COMPLETED'
                : index === currentStep && jobData.status === 'running'
                  ? 'RUNNING'
                  : 'PENDING',
            }))
          );

          if (jobStatus === 'failed') {
            throw new Error(jobData.error || 'Provider-backed research failed.');
          }
          if (jobStatus === 'completed' && finishedDossier) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }

        if (!finishedDossier) {
          throw new Error(
            jobStatus === 'completed'
              ? 'Research completed without returning a dossier.'
              : 'Research did not return a dossier within 3 minutes.'
          );
        }

        setActiveDossier(finishedDossier);
        setAgentResult({
          mode: 'prospect',
          dossier: finishedDossier,
          guildsRun,
        });
      }

      // Mark stages completed only when execution actually succeeded cleanly
      setAgentSteps((prev) => prev.map((s) => ({ ...s, status: 'COMPLETED' })));
      void loadLatestActivity(true);
    } catch (err: any) {
      setDispatchError(err.message || 'Error executing agent research mission');
      setAgentSteps((prev) =>
        prev.map((s) => (s.status === 'RUNNING' ? { ...s, status: 'PENDING' } : s))
      );
    } finally {
      setIsDispatching(false);
    }
  };

  return (
    <div className="space-y-8 animate-fadeIn pb-16 max-w-7xl mx-auto">
      {/* 1. Header Banner */}
      <div className="rounded-3xl bg-gradient-to-r from-slate-900 via-indigo-950 to-blue-950 p-6 sm:p-8 text-white shadow-xl relative overflow-hidden border border-indigo-900/50">
        <div className="absolute top-0 right-0 -mt-10 -mr-10 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
          <div className="space-y-2">
            <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 text-xs font-semibold">
              <Bot className="h-3.5 w-3.5 text-sky-400" />
              <span>{effectiveDirectByok ? 'Direct BYOK + GTM Research' : 'Guilds.run + GTM Research'}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Autonomous Agent Workspace
            </h1>
            <p className="text-sm text-slate-300 max-w-2xl leading-relaxed">
              {effectiveDirectByok
                ? 'Provider-backed research runs 4 specialized agents directly with your workspace’s encrypted AI key and configured enrichment integrations.'
                : 'Provider-backed research combines the Guilds run with company, contact, technology, and buying-signal data returned by configured integrations.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={checkGuildsHealth}
              disabled={isChecking}
              className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold backdrop-blur-sm border border-white/15 transition-all flex items-center space-x-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
              <span>Verify Health</span>
            </button>

            {!effectiveDirectByok ? (
              <a
                href="http://127.0.0.1:8080"
                target="_blank"
                rel="noreferrer"
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white text-xs font-bold shadow-lg shadow-blue-500/25 transition-all flex items-center space-x-2"
              >
                <span>Open Guilds Studio</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            ) : (
              <span className="px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-xs font-bold flex items-center space-x-2">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                <span>Direct BYOK Cloud Mode</span>
              </span>
            )}
          </div>
        </div>

        {/* Live Status Indicators */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-6 pt-6 border-t border-white/10 text-xs">
          <div className="flex items-center space-x-2.5">
            <span className={`h-2.5 w-2.5 rounded-full ${guildsOnline ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
            <div>
              <span className="text-slate-400">{effectiveDirectByok ? 'AI Execution Runtime:' : 'Guilds Orchestrator:'}</span>{' '}
              <span className="font-bold text-white">
                {effectiveDirectByok
                  ? guildsOnline
                    ? 'Direct BYOK Ready'
                    : 'Awaiting BYOK LLM Key'
                  : guildsOnline
                    ? 'Connected (Port 8080)'
                    : 'Reconnecting...'}
              </span>
            </div>
          </div>

          <div className="flex items-center space-x-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
            <div>
              <span className="text-slate-400">GTM MCP Protocol:</span>{' '}
              <span className="font-bold text-white">Active (/mcp/sse)</span>
            </div>
          </div>

          <div className="flex items-center space-x-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
            <div>
              <span className="text-slate-400">Research workflow:</span>{' '}
              <span className="font-bold text-white">Scout, Firmographics, Signals, Dossier</span>
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="flex items-center space-x-2 border-b border-slate-200/80 pb-3">
        <button
          onClick={() => setActiveTab('control')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'control'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 bg-slate-100/80'
          }`}
        >
          Dispatch & Live Stream
        </button>

        <button
          onClick={() => setActiveTab('agents')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'agents'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 bg-slate-100/80'
          }`}
        >
          The 4 Guild Agents
        </button>

        <button
          onClick={() => setActiveTab('tools')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'tools'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 bg-slate-100/80'
          }`}
        >
          13 GTM MCP Tools
        </button>

        <button
          onClick={() => setActiveTab('embed')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'embed'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 bg-slate-100/80'
          }`}
        >
          Studio Embed & Sandbox
        </button>
      </div>

      {/* TAB 1: DISPATCH & LIVE STREAM */}
      {activeTab === 'control' && (
        <div className="space-y-6">
          {/* Multi-Agent Research Mission Dispatcher Bar */}
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 sm:p-7 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                  <Sparkles className="h-4 w-4 text-sky-600" />
                  <span>Research Any Company</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                    Live Engine
                  </span>
                </h3>
                <p className="text-xs text-slate-500">
                  Write any company domain below. The 4 agents will audit DNS, web headers, customer pains, and ICP fit.
                </p>
              </div>

              {/* Research Mode Switcher */}
              <div className="flex items-center space-x-1 p-1 rounded-xl bg-slate-100 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setResearchMode('prospect')}
                  className={`px-3 py-1.5 rounded-lg transition-all ${
                    researchMode === 'prospect'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  🎯 Prospect Intel
                </button>
                <button
                  type="button"
                  onClick={() => setResearchMode('my-company')}
                  className={`px-3 py-1.5 rounded-lg transition-all ${
                    researchMode === 'my-company'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  🏢 Audit My Company
                </button>
              </div>
            </div>

            {/* Quick Fill Chips */}
            <div className="flex items-center space-x-2 flex-wrap gap-y-1.5 pt-1">
              <span className="text-[11px] text-slate-400 font-medium">Quick Fill:</span>
              {userCompany?.domain && (
                <button
                  type="button"
                  onClick={() => {
                    setTargetQuery(userCompany.domain);
                    setResearchMode('my-company');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold border border-emerald-200 transition-all flex items-center space-x-1"
                >
                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                  <span>My Company ({userCompany.domain})</span>
                </button>
              )}
              {[
                { name: 'Claude', domain: 'claude.ai' },
                { name: 'Stripe', domain: 'stripe.com' },
                { name: 'OpenAI', domain: 'openai.com' },
                { name: 'Linear', domain: 'linear.app' },
              ].map((item) => (
                <button
                  key={item.domain}
                  type="button"
                  onClick={() => setTargetQuery(item.domain)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold border border-slate-200/80 transition-all"
                >
                  {item.domain}
                </button>
              ))}
            </div>

            {/* Input Form */}
            <form onSubmit={handleLaunchAgentMission} className="flex flex-col sm:flex-row gap-3 pt-1">
              <div className="relative flex-1">
                <Globe className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={targetQuery}
                  onChange={(e) => setTargetQuery(e.target.value)}
                  placeholder="Enter domain (e.g. stripe.com, claude.ai, openai.com, linear.app)..."
                  className="w-full pl-10 pr-4 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 font-medium"
                />
              </div>

              <button
                type="submit"
                disabled={isDispatching || !targetQuery.trim()}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-600 hover:from-blue-500 hover:to-sky-500 active:bg-blue-700 text-white text-xs font-bold flex items-center justify-center space-x-2 shadow-md shadow-blue-500/20 transition-all disabled:opacity-50 whitespace-nowrap"
              >
                {isDispatching ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Research pipeline is running...</span>
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 fill-white" />
                    <span>Run 4-Agent Mission</span>
                  </>
                )}
              </button>
            </form>

            {dispatchError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center space-x-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>{dispatchError}</span>
              </div>
            )}
          </div>

          {/* Synced Latest Guilds Run & Live Workspace Chats (persists across tabs & reloads) */}
          {latestActivity && (
            <GuildsRunActivityPanel
              data={latestActivity}
              isRefreshing={isRefreshingActivity}
              onRefresh={() => void loadLatestActivity()}
              title="Latest Guilds Run & Workspace Chats (Synced)"
            />
          )}

          {/* Research pipeline progress */}
          {(isDispatching || agentResult) && (
            <div className="bg-slate-900 text-white rounded-3xl p-6 border border-slate-800 space-y-4 animate-fadeIn shadow-xl">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
                <div className="flex items-center space-x-3">
                  <div className="h-9 w-9 rounded-xl bg-sky-500/20 border border-sky-400/30 text-sky-400 flex items-center justify-center">
                    <Bot className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-white flex items-center space-x-2">
                      <span>{effectiveDirectByok ? 'gtm-research-agents (Direct BYOK)' : 'gtm-research-guild (Port 8080)'}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          agentResult?.guildsRun?.status === 'completed'
                            ? 'bg-emerald-500/20 text-emerald-400 border-emerald-400/30'
                            : agentResult?.guildsRun?.status === 'failed' ||
                                agentResult?.guildsRun?.status === 'unavailable'
                              ? 'bg-rose-500/20 text-rose-300 border-rose-400/30'
                              : 'bg-amber-500/20 text-amber-300 border-amber-400/30'
                        }`}
                      >
                        {agentResult?.guildsRun?.status || (isDispatching ? 'RUNNING' : 'unavailable')}
                      </span>
                    </h4>
                    <p className="text-xs text-slate-400">
                      Actual Guilds run state is tracked separately from the provider pipeline below.
                    </p>
                  </div>
                </div>

                <div className="text-right text-xs text-slate-400">
                  Target: <span className="font-mono text-white font-semibold">{targetQuery}</span>
                </div>
              </div>

              {/* These stages track the native provider pipeline, not remote Guilds agent execution. */}
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                SignalFlow provider-backed pipeline stages
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {agentSteps.map((step, idx) => (
                  <div
                    key={idx}
                    className={`p-3.5 rounded-2xl border transition-all space-y-1.5 ${
                      step.status === 'COMPLETED'
                        ? 'bg-emerald-950/20 border-emerald-800/40 text-slate-200'
                        : step.status === 'RUNNING'
                        ? 'bg-sky-950/30 border-sky-500 text-white ring-1 ring-sky-500/50'
                        : 'bg-slate-800/40 border-slate-800 text-slate-400'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-xs text-sky-300">[STAGE {idx + 1}]</span>
                      {step.status === 'COMPLETED' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : step.status === 'RUNNING' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                      ) : (
                        <span className="h-2 w-2 rounded-full bg-slate-600" />
                      )}
                    </div>
                    <p className="text-[11px] font-semibold text-slate-300">{step.role}</p>
                    <p className="text-[10px] text-slate-400 leading-snug">{step.action}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Research results */}
          {agentResult && (
            <div className="space-y-6 animate-fadeIn">
              {/* Header Company Card */}
              {agentResult.mode === 'my-company' ? (
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 sm:p-7 relative overflow-hidden">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="flex items-start space-x-4">
                      <CompanyLogo
                        name={agentResult.name}
                        domain={agentResult.domain}
                        logoUrl={agentResult.logoUrl}
                        size="lg"
                      />
                      <div className="space-y-1">
                        <div className="flex items-center space-x-2 flex-wrap">
                          <h2 className="text-xl font-bold text-slate-900">{agentResult.name}</h2>
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Portfolio A (My Company)
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                          <span className="flex items-center">
                            <Globe className="h-3.5 w-3.5 mr-1 text-slate-400" />
                            {agentResult.domain}
                          </span>
                          <span className="flex items-center">
                            <Building2 className="h-3.5 w-3.5 mr-1 text-slate-400" />
                            {agentResult.industry || 'Industry not reported'}
                          </span>
                          <span className="flex items-center">
                            <Users className="h-3.5 w-3.5 mr-1 text-slate-400" />
                            {agentResult.employeeCount ? `~${agentResult.employeeCount} employees` : 'Employee count not reported'}
                          </span>
                          <span className="flex items-center">
                            <MapPin className="h-3.5 w-3.5 mr-1 text-slate-400" />
                            {agentResult.location}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0">
                      <span className="px-3 py-1 rounded-xl bg-sky-50 text-sky-700 text-xs font-bold border border-sky-200">
                        Company profile
                      </span>
                    </div>
                  </div>

                  <p className="mt-4 pt-4 border-t border-slate-100 text-sm text-slate-600 leading-relaxed">
                    {agentResult.description}
                  </p>
                </div>
              ) : (
                /* Prospect Header Card */
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 sm:p-7 relative overflow-hidden">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="flex items-start space-x-4">
                      <CompanyLogo
                        name={agentResult.dossier?.company?.name}
                        domain={agentResult.dossier?.company?.domain}
                        logoUrl={agentResult.dossier?.company?.logoUrl}
                        size="lg"
                      />
                      <div className="space-y-1">
                        <div className="flex items-center space-x-2 flex-wrap">
                          <h2 className="text-xl font-bold text-slate-900">
                            {agentResult.dossier?.company?.name}
                          </h2>
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                            Target Account (Portfolio B)
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {agentResult.dossier?.scores?.priorityScore >= 70
                              ? 'High Priority Target'
                              : agentResult.dossier?.scores?.priorityScore >= 40
                                ? 'Warm Target'
                                : 'Low Priority Target'}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                          <span className="flex items-center">
                            <Globe className="h-3.5 w-3.5 mr-1 text-slate-400" />
                            {agentResult.dossier?.company?.domain}
                          </span>
                          <span className="flex items-center">
                            <Building2 className="h-3.5 w-3.5 mr-1 text-slate-400" />
                            {agentResult.dossier?.company?.industry || 'Industry not reported'}
                          </span>
                          <span className="flex items-center">
                            <Users className="h-3.5 w-3.5 mr-1 text-slate-400" />
                            {agentResult.dossier?.company?.employeeCount
                              ? `~${agentResult.dossier.company.employeeCount} employees`
                              : 'Employee count not reported'}
                          </span>
                          <span className="flex items-center">
                            <MapPin className="h-3.5 w-3.5 mr-1 text-slate-400" />
                            {agentResult.dossier?.company?.headquarters?.city},{' '}
                            {agentResult.dossier?.company?.headquarters?.country}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Scores on Top Right */}
                    <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                      <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 text-center">
                        <div className="text-lg font-black text-blue-600">
                          {agentResult.dossier?.scores?.icpFitScore ?? '—'}{agentResult.dossier?.scores?.icpFitScore != null ? '%' : ''}
                        </div>
                        <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                          ICP Fit
                        </div>
                      </div>

                      <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 text-center">
                        <div className="text-lg font-black text-emerald-600">
                          {agentResult.dossier?.scores?.buyingIntentScore ?? '—'}{agentResult.dossier?.scores?.buyingIntentScore != null ? '%' : ''}
                        </div>
                        <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                          Intent
                        </div>
                      </div>
                    </div>
                  </div>

                  <p className="mt-4 pt-4 border-t border-slate-100 text-sm text-slate-600 leading-relaxed">
                    {agentResult.dossier?.company?.description}
                  </p>
                </div>
              )}

              {/* Two Column Grids (Products & Customer Pains from 4 Agents) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Column 1: Product Capabilities & Technographics */}
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Layers className="h-4 w-4 text-sky-600" />
                      <h3 className="text-sm font-bold text-slate-900">
                        {agentResult.mode === 'my-company'
                          ? 'Product Capabilities & Workflows'
                          : 'Detected Technographics & Stack'}
                      </h3>
                    </div>
                    <span className="text-[11px] font-medium text-slate-400">
                      Audited by firmographic-analyst
                    </span>
                  </div>

                  {agentResult.mode === 'my-company' ? (
                    <div className="space-y-3">
                      {(agentResult.products || []).map((prod: any, idx: number) => (
                        <div
                          key={idx}
                          className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/70 space-y-2"
                        >
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-slate-900">{prod.name}</h4>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-sky-50 text-sky-700 border border-sky-200">
                              {prod.category}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600">{prod.description}</p>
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
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {(agentResult.dossier?.technographics || []).map((tech: any, idx: number) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-200/70 space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900">{tech.name}</span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200">
                              {tech.category}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500">{tech.evidence}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Column 2: Customer Pains & Commercial Value Props */}
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <ShieldCheck className="h-4 w-4 text-emerald-600" />
                      <h3 className="text-sm font-bold text-slate-900">
                        {agentResult.mode === 'my-company'
                          ? 'Customer Pains Solved & Differentiators'
                          : 'Buying Signals & Target Pain Points'}
                      </h3>
                    </div>
                    <span className="text-[11px] font-medium text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 font-semibold">
                      Analyzed by buying-signal-tracker
                    </span>
                  </div>

                  {agentResult.mode === 'my-company' ? (
                    <div className="space-y-3">
                      {(agentResult.pains || []).map((item: any, idx: number) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-200/70 space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900 flex items-center">
                              <span className="h-1.5 w-1.5 rounded-full bg-rose-500 mr-2 shrink-0" />
                              {item.pain}
                            </span>
                            <span className="text-[10px] font-medium text-slate-500">
                              Target: {item.targetBuyer || 'Data Lead'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 pl-3.5">{item.symptom}</p>
                        </div>
                      ))}

                      {/* Commercial Differentiators */}
                      <div className="pt-3 border-t border-slate-100 space-y-1.5">
                        <h4 className="text-xs font-semibold text-slate-700">Commercial Differentiators:</h4>
                        {(agentResult.valueProps || []).map((vp: string, idx: number) => (
                          <div key={idx} className="flex items-start text-xs text-slate-600">
                            <CheckCircle2 className="h-3.5 w-3.5 text-sky-500 mr-2 shrink-0 mt-0.5" />
                            <span>{vp}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {(agentResult.dossier?.signals || []).map((sig: any, idx: number) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-200/70 space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900 flex items-center">
                              <TrendingUp className="h-3.5 w-3.5 text-emerald-600 mr-1.5" />
                              {sig.title}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {sig.type}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">{sig.summary}</p>
                        </div>
                      ))}

                      {/* Outreach Draft Preview */}
                      {agentResult.dossier?.scores?.suggestedColdEmail && (() => {
                        const firstEmail = agentResult.dossier?.contacts?.find(
                          (c: any) => c.contactPoints?.[0]?.value
                        )?.contactPoints?.[0]?.value;
                        const coldEmail = agentResult.dossier.scores.suggestedColdEmail;
                        return (
                          <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200/70 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-indigo-900">
                                Synthesized Outreach Brief:
                              </span>
                              {firstEmail && (
                                <a
                                  href={buildMailtoHref({
                                    to: firstEmail,
                                    subject: coldEmail.subject,
                                    hook: coldEmail.hook,
                                    body: coldEmail.body,
                                    callToAction: coldEmail.callToAction,
                                    companyName: agentResult.dossier?.company?.name,
                                  })}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-semibold"
                                >
                                  <Send className="h-2.5 w-2.5" />
                                  <span>Email Contact</span>
                                </a>
                              )}
                            </div>
                            <p className="text-[11px] font-semibold text-indigo-800">
                              Subject: {coldEmail.subject}
                            </p>
                            <p className="text-xs text-indigo-700 line-clamp-2">
                              {coldEmail.body}
                            </p>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>

              {/* Contacts / Decision Makers Card (When available) */}
              {agentResult.dossier?.contacts?.length > 0 && (
                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Users className="h-4 w-4 text-purple-600" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Discovered Executive Decision-Makers
                      </h3>
                    </div>
                    <span className="text-[11px] font-medium text-slate-400">
                      Found by buying-signal-tracker
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    {agentResult.dossier.contacts.map((contact: any, idx: number) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-900">{contact.fullName}</span>
                          {typeof contact.confidenceScore === 'number' && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                              {contact.confidenceScore}% Match
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 font-medium">{contact.title}</p>
                        {contact.contactPoints?.[0]?.value && (
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-600 font-mono pt-1">
                            <div className="flex items-center min-w-0">
                              <Mail className="h-3 w-3 mr-1 text-slate-400 shrink-0" />
                              <span className="truncate">{contact.contactPoints[0].value}</span>
                            </div>
                            <a
                              href={buildMailtoHref({
                                to: contact.contactPoints[0].value,
                                subject: agentResult.dossier?.scores?.suggestedColdEmail?.subject,
                                hook: agentResult.dossier?.scores?.suggestedColdEmail?.hook,
                                body: agentResult.dossier?.scores?.suggestedColdEmail?.body,
                                callToAction: agentResult.dossier?.scores?.suggestedColdEmail?.callToAction,
                                companyName: agentResult.dossier?.company?.name,
                              })}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-sans text-[10px] font-semibold shrink-0"
                            >
                              <Send className="h-2.5 w-2.5" />
                              <span>Email</span>
                            </a>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Calibrated Ideal Customer Profile (ICP) Card from Dossier Architect */}
              {agentResult.suggestedIcp && (
                <div className="bg-gradient-to-br from-indigo-900 via-slate-900 to-slate-950 text-white rounded-3xl p-6 sm:p-7 shadow-xl shadow-indigo-950/20 border border-indigo-500/20 space-y-5 animate-fadeIn">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center space-x-3">
                      <div className="h-10 w-10 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-400">
                        <Sparkles className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="flex items-center space-x-2">
                          <h3 className="text-base font-bold text-white">
                            {agentResult.suggestedIcp.name}
                          </h3>
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">
                            Calibrated by dossier-architect
                          </span>
                        </div>
                        <p className="text-xs text-slate-400">
                          Auto-calibrated enterprise B2B customer targeting rules generated in real-time.
                        </p>
                      </div>
                    </div>

                    {onGoToIcp && (
                      <button
                        type="button"
                        onClick={onGoToIcp}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all flex items-center space-x-1.5 self-start sm:self-auto shadow-md shadow-indigo-600/30"
                      >
                        <span>View Strategy & Rules</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                    <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-300 block">
                        Target Enterprise Sectors
                      </span>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {(agentResult.suggestedIcp.target_industries || []).map((ind: string, idx: number) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-lg text-xs bg-indigo-950/60 border border-indigo-500/30 text-indigo-200"
                          >
                            {ind}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-sky-300 block">
                        Key Decision-Maker Personas
                      </span>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {(agentResult.suggestedIcp.target_roles || []).map((role: string, idx: number) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-lg text-xs bg-sky-950/60 border border-sky-500/30 text-sky-200"
                          >
                            {role}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 block">
                        Required Technographics
                      </span>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {(agentResult.suggestedIcp.required_technologies || []).map((tech: string, idx: number) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-lg text-xs bg-emerald-950/60 border border-emerald-500/30 text-emerald-200"
                          >
                            {tech}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  {agentResult.suggestedIcp.buying_triggers?.length > 0 && (
                    <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300 block">
                        Active Buying Signals & Triggers
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-300">
                        {agentResult.suggestedIcp.buying_triggers.map((trigger: string, idx: number) => (
                          <div key={idx} className="flex items-start space-x-2">
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-400 mt-1.5 shrink-0" />
                            <span>{trigger}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Evidence Provenance Card */}
              <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <CheckCircle2 className="h-4 w-4 text-blue-600" />
                    <h3 className="text-sm font-bold text-slate-900">Evidence Provenance & Fact Integrity</h3>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">
                    {agentResult.guildsRun?.guildName || 'Guilds run not available'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/70 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">DNS & HTTP Probes</span>
                      <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-slate-100 text-slate-700">
                        {agentResult.mode === 'prospect' && agentResult.dossier?.technographics?.length > 0
                          ? 'Observed'
                          : 'Not reported'}
                      </span>
                    </div>
                    <p className="text-slate-600 text-[11px]">
                      Live DNS and web fingerprints returned by the research tools.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/70 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">Guilds Remote Run</span>
                      <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-slate-100 text-slate-700">
                        {agentResult.guildsRun?.status || 'Not reported'}
                      </span>
                    </div>
                    <p className="text-slate-600 text-[11px]">
                      {['completed', 'partial'].includes(agentResult.guildsRun?.status || '')
                        ? 'Remote Guilds agents ran; individual outcomes and responses are listed below.'
                        : agentResult.guildsRun?.error || 'Remote Guilds response was not returned for this run.'}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/70 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">SSRF & Injection Guard</span>
                      <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                        Protected
                      </span>
                    </div>
                    <p className="text-slate-600 text-[11px]">
                      Read-only MCP queries isolated within safe network boundaries.
                    </p>
                  </div>
                </div>

                {/* Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
                  <div className="text-xs text-slate-500 font-medium">
                    Structured scores and provider findings come from the SignalFlow research pipeline.
                  </div>

                  <div className="flex items-center space-x-2.5">
                    {activeDossier && onSelectDossier && (
                      <button
                        type="button"
                        onClick={() => onSelectDossier(activeDossier)}
                        className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 hover:from-blue-700 hover:to-sky-600 text-white text-xs font-semibold shadow-md shadow-sky-500/20 transition-all flex items-center space-x-1.5"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Inspect Full Dossier</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleLaunchAgentMission()}
                      disabled={isDispatching}
                      className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-all flex items-center space-x-1.5"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isDispatching ? 'animate-spin' : ''}`} />
                      <span>Re-run research</span>
                    </button>
                  </div>
                </div>

                <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-sm font-bold text-slate-900">Guilds Live Agent Responses</h3>
                      <span className="text-[11px] font-medium text-slate-500">
                        {agentResult.guildsRun?.status || 'unavailable'}
                      </span>
                    </div>
                    {!agentResult.guildsRun?.agents?.length && agentResult.guildsRun?.response ? (
                      <pre className="whitespace-pre-wrap break-words text-sm text-slate-700 font-sans leading-relaxed">
                        {agentResult.guildsRun.response}
                      </pre>
                    ) : !agentResult.guildsRun?.agents?.length ? (
                      <p className="text-xs text-slate-500">
                        {agentResult.guildsRun?.error || 'No Guilds assistant response was returned. The structured dossier below contains the available provider-backed data.'}
                      </p>
                    ) : null}
                    {agentResult.guildsRun?.agents?.length > 0 && (
                      <p className="text-[11px] text-slate-500">
                        Results come from these Guilds runs. Agent narratives are not independently verified; check their cited sources.
                      </p>
                    )}
                    {agentResult.guildsRun?.agents?.length > 0 && (
                      <div className="space-y-3 pt-3 border-t border-slate-100">
                        {agentResult.guildsRun.agents.map((agent: {
                          agentName: string;
                          agentId?: string;
                          runId?: string;
                          status: string;
                          response?: string;
                          error?: string;
                        }) => (
                          <section key={agent.agentName} className="rounded-xl border border-slate-200 p-4 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className="text-xs font-semibold text-slate-800">{agent.agentName}</h4>
                              <span className="text-[11px] font-medium text-slate-500">{agent.status}</span>
                            </div>
                            {agent.runId && (
                              <p className="text-[10px] font-mono text-slate-400 break-all">Run: {agent.runId}</p>
                            )}
                            {agent.response ? (
                              <pre className="whitespace-pre-wrap break-words text-xs text-slate-700 font-sans leading-relaxed">
                                {agent.response}
                              </pre>
                            ) : (
                              <p className="text-xs text-slate-500">
                                {agent.error || 'No response returned.'}
                              </p>
                            )}
                          </section>
                        ))}
                      </div>
                    )}
                  </div>

                {activeDossier && <DossierView dossier={activeDossier} />}
              </div>
            </div>
          )}

          {/* Architecture Data Flow Diagram Card */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
              <Activity className="h-4 w-4 text-indigo-600" />
              <span>Real-Time Model Context Protocol (MCP) Architecture</span>
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Guilds agents do not have direct database access or production secrets. All interaction happens via strictly guarded, authenticated Model Context Protocol SSE endpoints:
            </p>

            <div className="bg-slate-900 text-slate-200 p-4 rounded-xl font-mono text-[11px] leading-relaxed overflow-x-auto border border-slate-800">
              <p className="text-sky-400 font-bold mb-2"># Live Execution Pipeline:</p>
              <p className="text-slate-400">
                1. Agent Workspace ➔ POST /v1/enrich ({effectiveDirectByok ? 'Cloudflare BFF ➔ Hosted Backend' : 'SignalFlow Backend on Port 4001'})
              </p>
              <p className="text-slate-400">
                2. {effectiveDirectByok
                  ? 'ByokLlmRunner executes 4 isolated agents directly with workspace encrypted LLM keys'
                  : 'GuildsAdapter triggers remote run in Guilds Orchestrator (Port 8080)'}
              </p>
              <p className="text-slate-400">3. Agents run alongside provider-backed enrichment in SignalFlow</p>
              <p className="text-emerald-400">4. EvidenceValidator intercepts tool responses, strips SSRF & script directives</p>
              <p className="text-slate-400">5. SignalFlow calculates ICP Fit, Intent Decay & Priority from collected evidence</p>
              <p className="text-indigo-400">6. Result persisted in PostgreSQL & presented in Target Pipeline table</p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: THE 4 SPECIALIZED AGENTS */}
      {activeTab === 'agents' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {GTM_GUILD_AGENTS.map((agent) => (
            <div
              key={agent.id}
              className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 space-y-4 hover:shadow-md transition-shadow"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center space-x-3">
                  <div
                    className={`h-10 w-10 rounded-xl bg-gradient-to-br ${agent.badgeColor} text-white flex items-center justify-center font-bold shadow-md shadow-indigo-500/10`}
                  >
                    <Bot className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">{agent.name}</h4>
                    <p className="text-[11px] text-slate-500 font-medium">{agent.role}</p>
                  </div>
                </div>

                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase tracking-wider">
                  {agent.status}
                </span>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">{agent.description}</p>

              <div>
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">
                  Authorized MCP Tools
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {agent.mcpTools.map((tool) => (
                    <span
                      key={tool}
                      className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[10px] border border-slate-200"
                    >
                      {tool}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: 13 GTM MCP TOOLS */}
      {activeTab === 'tools' && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Registered Model Context Protocol Tools</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                13 read-only GTM intelligence tools exposed strictly over standard SSE transport.
              </p>
            </div>
            <span className="px-3 py-1 rounded-xl bg-sky-50 text-sky-700 font-bold text-xs border border-sky-200">
              Protocol: 2024-11-05
            </span>
          </div>

          <div className="divide-y divide-slate-100 text-xs">
            {[
              { name: 'search_companies', category: 'Firmographics', desc: 'Resolves candidate company domain and firmographics' },
              { name: 'get_company_profile', category: 'Firmographics', desc: 'Normalized profile (industry, size, HQ, description)' },
              { name: 'research_company', category: 'Orchestration', desc: 'Triggers full multi-source analysis and scoring' },
              { name: 'get_company_evidence', category: 'Audit', desc: 'Returns verified evidence items with SSRF check' },
              { name: 'search_decision_makers', category: 'Lead Discovery', desc: 'Discovers stakeholders matching target roles (CTO/VP)' },
              { name: 'find_business_email', category: 'Lead Discovery', desc: 'Finds verified professional email for contact' },
              { name: 'verify_business_email', category: 'Deliverability', desc: 'Checks MX records and syntax deliverability' },
              { name: 'get_contact_profile', category: 'Lead Discovery', desc: 'Returns complete stakeholder contact dossier' },
              { name: 'search_company_news', category: 'Signals', desc: 'Real-time PR, funding, and growth news events' },
              { name: 'get_company_buying_signals', category: 'Signals', desc: 'Time-decayed intent signals with half-life formula' },
              { name: 'get_technology_observations', category: 'Technographics', desc: '$0 cost DNS MX/TXT and web header detector' },
              { name: 'get_research_job_status', category: 'Operational', desc: 'Checks async enrichment job step and state' },
              { name: 'get_provider_usage_budget', category: 'Operational', desc: 'Enforces rate limit caps and credit budgets' },
            ].map((t) => (
              <div key={t.name} className="py-2.5 flex items-center justify-between">
                <div className="space-y-0.5">
                  <span className="font-mono font-bold text-slate-900">{t.name}</span>
                  <p className="text-slate-500 text-[11px]">{t.desc}</p>
                </div>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-semibold border border-slate-200">
                  {t.category}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: STUDIO EMBED & SANDBOX */}
      {activeTab === 'embed' && (
        <div className="space-y-6">
          {/* Security & Frame Policy Notice */}
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start space-x-3 text-xs">
            <Lock className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">Frame Security & Origin Isolation Architecture</p>
              <p className="text-amber-800 leading-relaxed">
                Guilds.run is configured with strict <span className="font-mono font-semibold">X-Frame-Options: SAMEORIGIN</span> headers and root-relative static asset routing to prevent clickjacking and session hijacking. Direct cross-origin iframes are safely intercepted. Use the interactive launch button below to open the isolated multi-agent studio directly.
              </p>
            </div>
          </div>

          {/* Embedded Studio or Direct Window Launch Card */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-8 text-center space-y-5">
            <div className="h-14 w-14 rounded-2xl bg-gradient-to-tr from-sky-500 to-indigo-600 text-white flex items-center justify-center mx-auto shadow-lg shadow-indigo-500/20">
              <Server className="h-7 w-7" />
            </div>

            <div className="max-w-md mx-auto space-y-1">
              <h3 className="text-lg font-bold text-slate-900">
                {effectiveDirectByok ? 'Direct BYOK Cloud Multi-Agent Engine' : 'Guilds.run Multi-Agent Studio'}
              </h3>
              <p className="text-xs text-slate-500">
                {effectiveDirectByok ? (
                  <>
                    Runtime: <span className="font-mono font-semibold">Direct BYOK (Tenant-Isolated)</span> | Protocol:{' '}
                    <span className="font-mono font-semibold">OpenRouter / OpenAI / Gemini</span>
                  </>
                ) : (
                  <>
                    Host URL: <span className="font-mono font-semibold">http://127.0.0.1:8080</span> | Protocol:{' '}
                    <span className="font-mono font-semibold">Fastify + OpenSandbox Docker</span>
                  </>
                )}
              </p>
            </div>

            {!effectiveDirectByok && (
              <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
                <a
                  href="http://127.0.0.1:8080"
                  target="_blank"
                  rel="noreferrer"
                  className="w-full sm:w-auto px-6 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-md transition-all flex items-center justify-center space-x-2"
                >
                  <span>Launch Guilds Workspace in New Window</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>

                <a
                  href="http://127.0.0.1:4001/mcp"
                  target="_blank"
                  rel="noreferrer"
                  className="w-full sm:w-auto px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold border border-slate-200 transition-all flex items-center justify-center space-x-1.5"
                >
                  <span>Inspect MCP Discovery Endpoint</span>
                  <Terminal className="h-3.5 w-3.5" />
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
