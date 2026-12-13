'use client';

import React, { useState } from 'react';
import {
  Search,
  SlidersHorizontal,
  Sparkles,
  ArrowRight,
  Briefcase,
  Users,
  Check,
  X,
  Building2,
  ChevronDown,
  CornerDownLeft,
  Scale,
  Bot,
  MapPin,
  Cpu,
  TrendingUp,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { ICPProfile } from '@signalflow/shared';
import { buildByokPromptFromStatus, parseByokGateResponse, type ByokGatePrompt } from '@/lib/byokGate';

interface SearchHeroProps {
  onSearch: (domain: string, icp: Partial<ICPProfile>) => void;
  onCompare?: (domains: string[], icp: Partial<ICPProfile>) => void;
  onCampaignLaunched?: (campaignId: string) => void;
  onGoToIcp?: () => void;
  onRequireByok?: (gate?: ByokGatePrompt) => void;
  byokStatus?: any;
  isLoading: boolean;
  userCompany?: any;
  activeIcp?: any;
}

const SAMPLE_NATURAL_PROMPTS = [
  {
    title: 'Modern ETL/Data Infrastructure Buyers',
    text: 'Find 50–500 employee B2B SaaS companies in the US and UK that may need ETL/ELT automation. Prioritize companies using Snowflake, BigQuery or Databricks where there is public evidence, hiring data engineers, expanding their data infrastructure, or experiencing relevant data-integration challenges. Find the Head of Data or CTO.',
  },
  {
    title: 'FinTech High-Velocity Data Sync',
    text: 'Discover 100–1000 employee FinTech companies in North America with high data pipeline complexity, active engineering hiring, and modern cloud databases.',
  },
  {
    title: 'E-Commerce Cloud Pipeline Migration',
    text: 'Identify scaling E-commerce brands with 50-250 employees using Shopify and PostgreSQL that are expanding their analytics engineering team.',
  },
];

const SAMPLE_COMPANIES = [
  { name: 'Stripe', domain: 'stripe.com', category: 'FinTech Infrastructure' },
  { name: 'Linear', domain: 'linear.app', category: 'Product & Issue Tracking' },
  { name: 'Shopify', domain: 'shopify.com', category: 'E-Commerce Cloud' },
  { name: 'Supabase', domain: 'supabase.com', category: 'Cloud Postgres & Auth' },
  { name: 'Datadog', domain: 'datadoghq.com', category: 'Cloud Observability' },
];

const COMPARISON_PRESETS = [
  { label: 'Stripe vs Shopify', domains: ['stripe.com', 'shopify.com'] },
  { label: 'Linear vs Supabase', domains: ['linear.app', 'supabase.com'] },
  { label: 'Stripe vs Shopify vs Supabase', domains: ['stripe.com', 'shopify.com', 'supabase.com'] },
];

export const SearchHero: React.FC<SearchHeroProps> = ({
  onSearch,
  onCompare,
  onCampaignLaunched,
  onGoToIcp,
  onRequireByok,
  byokStatus,
  isLoading,
  userCompany,
  activeIcp,
}) => {
  const [searchMode, setSearchMode] = useState<'natural' | 'single' | 'compare'>('natural');

  const companyName = userCompany?.name || 'Our Company';
  const targetRolesList = Array.isArray(activeIcp?.target_roles) && activeIcp.target_roles.length > 0
    ? activeIcp.target_roles.slice(0, 3).join(', ')
    : 'CTO, VP of Engineering';
  const targetIndustriesStr = Array.isArray(activeIcp?.target_industries) && activeIcp.target_industries.length > 0
    ? activeIcp.target_industries.slice(0, 2).join(' and ')
    : 'B2B SaaS';

  const dynamicPrompts = [
    {
      title: `${companyName} High-Intent Buyers`,
      text: `Find 50–500 employee ${targetIndustriesStr} companies in North America and Europe with active engineering hiring, modern cloud infrastructure, and strong buying signals for ${companyName}. Find the ${targetRolesList}.`,
    },
    {
      title: `High-Growth Scaleups`,
      text: `Discover 100–1000 employee fast-growing companies that would benefit from ${companyName}'s solutions. Target ${targetRolesList}.`,
    },
    {
      title: `Infrastructure Modernization`,
      text: `Identify scaling companies facing operational friction or migrating infrastructure that match ${companyName}'s ICP. Find the CTO or VP of Engineering.`,
    },
  ];

  const activePrompts = userCompany ? dynamicPrompts : SAMPLE_NATURAL_PROMPTS;

  const [inputValue, setInputValue] = useState(
    userCompany
      ? dynamicPrompts[0].text
      : 'Find 50–500 employee B2B SaaS companies in North America and Europe with active engineering hiring, modern cloud infrastructure, and strong buying signals. Find the CTO or VP of Engineering.'
  );

  // Update prompt when user company switches
  React.useEffect(() => {
    if (userCompany?.name) {
      setInputValue(dynamicPrompts[0].text);
    }
  }, [userCompany?.name]);

  const [isIcpOpen, setIsIcpOpen] = useState(false);
  const [serviceOffering, setServiceOffering] = useState(
    userCompany?.description || activeIcp?.service_offering || 'Enterprise Cloud Platform & Automation Solutions'
  );
  const [targetRoles, setTargetRoles] = useState(
    targetRolesList
  );

  // Natural Language Pre-flight plan state
  const [isParsingPlan, setIsParsingPlan] = useState(false);
  const [parsedPlan, setParsedPlan] = useState<any | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isLaunchingCampaign, setIsLaunchingCampaign] = useState(false);
  const [campaignSuccess, setCampaignSuccess] = useState<string | null>(null);

  const normalizeDomain = (input: string): string => {
    let cleaned = input.trim().toLowerCase();
    cleaned = cleaned.replace(/^https?:\/\//i, '');
    cleaned = cleaned.replace(/\/.*$/, '');
    cleaned = cleaned.replace(/^www\./i, '');

    const commonMap: Record<string, string> = {
      stripe: 'stripe.com',
      linear: 'linear.app',
      shopify: 'shopify.com',
      supabase: 'supabase.com',
      datadog: 'datadoghq.com',
      vercel: 'vercel.com',
      notion: 'notion.so',
      slack: 'slack.com',
      openai: 'openai.com',
      github: 'github.com',
      retreeb: 'retreeb.com',
      ramp: 'ramp.com',
      postman: 'postman.com',
      brex: 'brex.com',
      vanta: 'vanta.com',
    };

    if (commonMap[cleaned]) return commonMap[cleaned];
    if (!cleaned.includes('.')) return `${cleaned}.com`;
    return cleaned;
  };

  const handleParsePrompt = async () => {
    if (!inputValue.trim()) return;
    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setParseError(preGate.missingDetails.join(' '));
      onRequireByok?.(preGate);
      return;
    }

    setIsParsingPlan(true);
    setParseError(null);
    setParsedPlan(null);

    try {
      const res = await fetch('/api/proxy/search/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: inputValue }),
      });

      const gate = await parseByokGateResponse(res);
      if (gate) {
        setParseError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to parse search query');
      }

      const data = await res.json();
      setParsedPlan(data);
    } catch (err: any) {
      console.error('Query parse error:', err);
      setParseError(err.message || 'Could not parse query plan');
    } finally {
      setIsParsingPlan(false);
    }
  };

  const handleLaunchCampaign = async () => {
    if (!parsedPlan) return;
    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setParseError(preGate.missingDetails.join(' '));
      onRequireByok?.(preGate);
      return;
    }

    setIsLaunchingCampaign(true);
    setCampaignSuccess(null);
    setParseError(null);

    try {
      const res = await fetch('/api/proxy/search/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawPrompt: inputValue,
          parsedPlan,
          icpProfileId: activeIcp?.id,
        }),
      });

      const gate = await parseByokGateResponse(res);
      if (gate) {
        setParseError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to launch discovery campaign');
      }

      const data = await res.json();
      setCampaignSuccess(`Campaign approved! Investigating candidate accounts in the background.`);
      if (onCampaignLaunched) {
        setTimeout(() => {
          onCampaignLaunched(data.campaignId);
        }, 1200);
      }
    } catch (err: any) {
      console.error('Campaign launch error:', err);
      setParseError(err.message || 'Failed to start campaign');
    } finally {
      setIsLaunchingCampaign(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputValue.trim() || isLoading) return;

    if (searchMode === 'natural') {
      handleParsePrompt();
      return;
    }

    const icpPayload = {
      serviceOffering,
      targetRoles: targetRoles.split(',').map((r: string) => r.trim()).filter(Boolean),
    };

    if (searchMode === 'compare' && onCompare) {
      const domains = inputValue
        .split(',')
        .map((d) => normalizeDomain(d))
        .filter(Boolean);
      if (domains.length >= 2) {
        onCompare(domains, icpPayload);
        return;
      }
    }

    const normalized = normalizeDomain(inputValue);
    onSearch(normalized, icpPayload);
  };

  return (
    <div className="w-full max-w-4xl mx-auto pt-8 pb-6">
      {/* Hero Badge & Headings */}
      <div className="text-center mb-6">
        <div className="inline-flex items-center space-x-2 px-3.5 py-1 rounded-full bg-sky-50 border border-sky-200 text-sky-700 text-xs font-semibold mb-3 shadow-sm">
          <span className="h-1.5 w-1.5 rounded-full bg-sky-500 animate-pulse" />
          <Sparkles className="h-3.5 w-3.5 text-sky-600" />
          <span>Stage 3 & 4 • Natural Language Discovery • Deep Account Intelligence</span>
        </div>

        <h1 className="text-3xl sm:text-5xl font-extrabold text-slate-900 tracking-tight leading-tight">
          Find, Qualify & Convert{' '}
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 via-sky-600 to-indigo-600">
            High-Intent Buyers
          </span>
        </h1>

        <p className="mt-2 text-sm sm:text-base text-slate-600 max-w-2xl mx-auto">
          Translate your product offering and ICP into real-time market searches. Discover target accounts with verifiable intent signals and live decision makers.
        </p>
      </div>

      {/* ICP Anchoring Notice when no Approved ICP is active */}
      {(!activeIcp || (activeIcp.status && activeIcp.status !== 'APPROVED')) && (
        <div className="mb-4 p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-sm">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Approve Pending ICP First (Recommended)</p>
              <p className="text-[11px] text-amber-800 mt-0.5 leading-relaxed">
                No Approved ICP is active yet. You can run exploratory searches now, or approve your Guilds ICP draft first so candidate discovery and buyer comparisons anchor cleanly to your Ideal Customer Profile.
              </p>
            </div>
          </div>
          {onGoToIcp && (
            <button
              type="button"
              onClick={onGoToIcp}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold transition-colors"
            >
              <span>Review ICP Strategy</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Mode Switcher Tabs */}
      <div className="flex justify-center mb-4">
        <div className="inline-flex p-1 bg-slate-100 rounded-2xl border border-slate-200/80 shadow-inner">
          <button
            type="button"
            onClick={() => {
              setSearchMode('natural');
              setParsedPlan(null);
              setInputValue(SAMPLE_NATURAL_PROMPTS[0].text);
            }}
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${searchMode === 'natural'
                ? 'bg-white text-blue-600 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Bot className="h-3.5 w-3.5" />
            <span>AI Query Planner</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchMode('single');
              setParsedPlan(null);
              setInputValue('stripe.com');
            }}
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${searchMode === 'single'
                ? 'bg-white text-blue-600 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Search className="h-3.5 w-3.5" />
            <span>Single Domain Recon</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchMode('compare');
              setParsedPlan(null);
              setInputValue('stripe.com, linear.app');
            }}
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${searchMode === 'compare'
                ? 'bg-white text-blue-600 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Scale className="h-3.5 w-3.5" />
            <span>Side-by-Side Compare</span>
          </button>
        </div>
      </div>

      {/* Center Command Card */}
      <div className="relative">
        <form
          onSubmit={handleSubmit}
          className="relative rounded-3xl bg-white border border-slate-200 shadow-hero focus-within:border-sky-400 focus-within:ring-4 focus-within:ring-sky-100 transition-all p-3.5"
        >
          {searchMode === 'natural' ? (
            /* Multi-line conversational prompt box */
            <div className="space-y-3">
              <div className="flex items-start space-x-3">
                <div className="pt-2 text-sky-600 shrink-0">
                  <Bot className="h-5 w-5" />
                </div>
                <textarea
                  rows={3}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  placeholder="Describe your target companies in plain English (e.g. 50-500 employee SaaS companies in US using Snowflake with data engineering job openings)..."
                  className="w-full bg-transparent border-0 px-1 py-1.5 text-slate-900 placeholder-slate-400 text-sm font-medium focus:outline-none resize-none leading-relaxed"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    Conversational Search
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 text-[10px] font-medium border border-sky-200">
                    Pre-Flight Plan Validation
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleParsePrompt}
                  disabled={isParsingPlan || !inputValue.trim()}
                  className="flex items-center space-x-2 px-5 py-2.5 rounded-2xl bg-gradient-to-r from-blue-600 to-sky-600 hover:from-blue-700 hover:to-sky-700 text-white text-xs font-semibold shadow-md shadow-blue-500/20 transition-all disabled:opacity-40"
                >
                  {isParsingPlan ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      <span>Parsing Criteria...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Analyze & Structure Query</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            /* Single domain / comparison domain bar */
            <div>
              <div className="flex items-center">
                <div className="pl-2 pr-2 text-sky-600">
                  {searchMode === 'compare' ? (
                    <Scale className="h-5 w-5 text-indigo-600" />
                  ) : (
                    <Search className="h-5 w-5" />
                  )}
                </div>

                <input
                  type="text"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  placeholder={
                    searchMode === 'compare'
                      ? 'Enter multiple domains separated by commas (e.g. stripe.com, linear.app, shopify.com)...'
                      : 'Search any company name or domain (e.g. Stripe, Linear, Shopify, Supabase)...'
                  }
                  disabled={isLoading}
                  className="w-full bg-transparent border-0 px-2 py-3 text-slate-900 placeholder-slate-400 text-sm sm:text-base font-medium focus:outline-none"
                />

                {inputValue && !isLoading && (
                  <button
                    type="button"
                    onClick={() => setInputValue('')}
                    className="p-1.5 mr-1 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="submit"
                  disabled={isLoading || !inputValue.trim()}
                  className="flex items-center space-x-2 px-5 py-3 rounded-2xl bg-gradient-to-r from-blue-600 to-sky-600 hover:from-blue-700 hover:to-sky-700 text-white text-xs sm:text-sm font-semibold shadow-md shadow-blue-500/25 transition-all disabled:opacity-40 flex-shrink-0"
                >
                  {isLoading ? (
                    <>
                      <span className="h-3.5 w-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                      <span className="hidden sm:inline">Processing...</span>
                    </>
                  ) : searchMode === 'compare' ? (
                    <>
                      <Scale className="h-4 w-4" />
                      <span>Compare Accounts</span>
                    </>
                  ) : (
                    <>
                      <span>Research</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </div>

              {/* Sub-bar */}
              <div className="pt-2 px-2 mt-1 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <button
                  type="button"
                  onClick={() => setIsIcpOpen(!isIcpOpen)}
                  className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                >
                  <Briefcase className="h-3 w-3 text-sky-600" />
                  <span>Offering: {serviceOffering.slice(0, 24)}...</span>
                  <ChevronDown className={`h-3 w-3 transition-transform ${isIcpOpen ? 'rotate-180' : ''}`} />
                </button>
                <span className="text-[11px] text-slate-400 font-mono">Press ↵ Enter</span>
              </div>
            </div>
          )}
        </form>

        {parseError && (
          <div className="mt-3 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-3 animate-fadeIn">
            <div className="flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
            {onRequireByok && (
              <button
                type="button"
                onClick={() => onRequireByok(buildByokPromptFromStatus(byokStatus) || undefined)}
                className="shrink-0 px-3 py-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold"
              >
                Open BYOK Settings
              </button>
            )}
          </div>
        )}

        {/* Pre-Flight Structured Criteria Card (Stage 3 Requirement) */}
        {parsedPlan && (
          <div className="mt-4 p-5 rounded-3xl bg-white border border-sky-200 shadow-xl shadow-sky-500/5 animate-fadeIn space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2">
                <div className="h-8 w-8 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      Pre-Flight Search Validation & Credit Budget
                    </h3>
                    {parsedPlan.planningSource === 'guilds-scout' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                        <Bot className="h-3 w-3" /> Planned by Guilds Scout
                        {parsedPlan.scoutRun?.runId ? ` (${parsedPlan.scoutRun.runId})` : ''}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold">
                        <SlidersHorizontal className="h-3 w-3" /> Deterministic Plan
                      </span>
                    )}
                    {parsedPlan.icpAnchored ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold">
                        Anchored to {parsedPlan.icpName || 'Approved ICP'} v{parsedPlan.icpVersion || 1}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                        Exploratory (No Approved ICP)
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Step 1 complete (gtm-scout structured your prompt). Click <strong className="text-emerald-700">Approve &amp; Launch Discovery Campaign</strong> below to search target companies with all 4 Guilds agents.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleLaunchCampaign}
                  disabled={isLaunchingCampaign}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs transition-all disabled:opacity-50"
                >
                  {isLaunchingCampaign ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  <span>Approve &amp; Launch</span>
                </button>
                <button
                  onClick={() => setParsedPlan(null)}
                  className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {/* Product */}
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Product Offered
                </span>
                <p className="font-semibold text-slate-900 mt-1">{parsedPlan.productOffered}</p>
              </div>

              {/* Geography */}
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Target Geography
                </span>
                <div className="flex flex-wrap gap-1 mt-1">
                  {(parsedPlan.geography || []).map((g: string, i: number) => (
                    <span
                      key={i}
                      className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-800 font-medium text-[11px]"
                    >
                      {g}
                    </span>
                  ))}
                </div>
              </div>

              {/* Company Size */}
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Employee Range
                </span>
                <p className="font-semibold text-slate-900 mt-1">
                  {parsedPlan.minEmployees}–{parsedPlan.maxEmployees} employees
                </p>
              </div>

              {/* Target Tech */}
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Target Tech Stack
                </span>
                <div className="flex flex-wrap gap-1 mt-1">
                  {(parsedPlan.relevantTechnologies || []).map((tech: string, i: number) => (
                    <span
                      key={i}
                      className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-800 font-medium text-[11px] border border-sky-200"
                    >
                      {tech}
                    </span>
                  ))}
                </div>
              </div>

              {/* Decision Makers */}
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Target Decision-Makers
                </span>
                <p className="font-semibold text-slate-900 mt-1">
                  {(parsedPlan.decisionMakers || []).join(', ')}
                </p>
              </div>

              {/* Credit Budget */}
              <div className="p-3 rounded-2xl bg-amber-50/60 border border-amber-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider">
                    Discovery Scope &amp; Budget
                  </span>
                  <select
                    aria-label="Target Account Count"
                    value={parsedPlan.targetCount || 4}
                    onChange={(e) => {
                      const nextCount = Number(e.target.value);
                      setParsedPlan({
                        ...parsedPlan,
                        targetCount: nextCount,
                        estimatedCredits: nextCount * 3,
                      });
                    }}
                    className="text-[11px] font-bold bg-white border border-amber-300 rounded-lg px-2 py-0.5 text-amber-900 focus:outline-none"
                  >
                    {[2, 4, 6, 8].map((n) => (
                      <option key={n} value={n}>
                        {n} accounts
                      </option>
                    ))}
                  </select>
                </div>
                <p className="font-bold text-amber-900 mt-1 text-xs">
                  Up to {parsedPlan.targetCount || 4} Target Accounts (~{parsedPlan.estimatedCredits || (parsedPlan.targetCount || 4) * 3} Credits)
                </p>
              </div>
            </div>

            {parsedPlan.plannerWarning && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] flex items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                <span>{parsedPlan.plannerWarning}</span>
              </div>
            )}

            {/* Buying Triggers */}
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Target Buying Triggers & Pain Indicators
              </span>
              <ul className="mt-1 list-disc list-inside space-y-0.5 text-slate-700 text-xs">
                {(parsedPlan.buyingTriggers || []).map((tr: string, i: number) => (
                  <li key={i}>{tr}</li>
                ))}
              </ul>
            </div>

            {Array.isArray(parsedPlan.suggestedDiscoveryQueries) && parsedPlan.suggestedDiscoveryQueries.length > 0 && (
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Live Provider Search Queries
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {parsedPlan.suggestedDiscoveryQueries.slice(0, 4).map((q: string, idx: number) => (
                    <span
                      key={idx}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 font-mono text-[11px]"
                    >
                      {q}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Launch Banner */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
              <p className="text-[11px] text-slate-500">
                Target discovery will scan public web sources, ATS job boards, and DNS signals without card charges.
              </p>

              <button
                type="button"
                onClick={handleLaunchCampaign}
                disabled={isLaunchingCampaign}
                className="flex items-center justify-center space-x-2 px-6 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all disabled:opacity-50"
              >
                {isLaunchingCampaign ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    <span>Launching Discovery Engine...</span>
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4" />
                    <span>Approve & Launch Discovery Campaign</span>
                  </>
                )}
              </button>
            </div>

            {campaignSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center space-x-2 animate-fadeIn">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>{campaignSuccess}</span>
              </div>
            )}
          </div>
        )}

        {/* Suggestion Chips */}
        <div className="mt-4 flex items-center justify-center flex-wrap gap-2 text-xs">
          {searchMode === 'natural' ? (
            <>
              <span className="text-slate-400 font-medium text-[11px]">Prompt templates:</span>
              {activePrompts.map((sample, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setInputValue(sample.text);
                    setParsedPlan(null);
                  }}
                  className="px-3 py-1 rounded-full bg-white hover:bg-sky-50 border border-slate-200 text-slate-700 hover:text-sky-800 text-[11px] font-semibold transition-all shadow-2xs"
                >
                  {sample.title}
                </button>
              ))}
            </>
          ) : searchMode === 'compare' ? (
            <>
              <span className="text-slate-400 font-medium text-[11px]">Compare presets:</span>
              {COMPARISON_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={isLoading}
                  onClick={() => {
                    setInputValue(preset.domains.join(', '));
                    if (onCompare) {
                      onCompare(preset.domains, {
                        serviceOffering,
                        targetRoles: targetRoles.split(',').map((r: string) => r.trim()).filter(Boolean),
                      });
                    }
                  }}
                  className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-sky-50 border border-slate-200 text-slate-700 hover:text-sky-800 text-xs font-medium shadow-2xs transition-all"
                >
                  <Scale className="h-3 w-3 text-indigo-500" />
                  <span className="font-semibold">{preset.label}</span>
                </button>
              ))}
            </>
          ) : (
            <>
              <span className="text-slate-400 font-medium text-[11px]">Instant test accounts:</span>
              {SAMPLE_COMPANIES.map((company) => (
                <button
                  key={company.domain}
                  type="button"
                  disabled={isLoading}
                  onClick={() => {
                    setInputValue(company.domain);
                    onSearch(company.domain, {
                      serviceOffering,
                      targetRoles: targetRoles.split(',').map((r: string) => r.trim()).filter(Boolean),
                    });
                  }}
                  className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-sky-50 border border-slate-200 text-slate-700 hover:text-sky-800 text-xs font-medium shadow-2xs transition-all"
                >
                  <span className="font-semibold">{company.name}</span>
                  <span className="text-[10px] text-slate-400 font-mono">• {company.domain}</span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
