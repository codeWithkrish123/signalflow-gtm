'use client';

import React, { useState, useEffect } from 'react';
import { Navbar, GtmNavigationTab } from '@/components/Navbar';
import { SearchHero } from '@/components/SearchHero';
import { ProgressStepper } from '@/components/ProgressStepper';
import { ComparisonView } from '@/components/ComparisonView';
import { DossierView } from '@/components/DossierView';
import { PortfolioAView } from '@/components/PortfolioAView';
import { IcpStrategyView } from '@/components/IcpStrategyView';
import { AccountsTableView } from '@/components/AccountsTableView';
import { SettingsModal } from '@/components/SettingsModal';
import { AgentWorkspaceView } from '@/components/AgentWorkspaceView';
import { AgentHealthCenterView } from '@/components/AgentHealthCenterView';
import { AuthModal, AuthUserInfo } from '@/components/AuthModal';
import { buildByokPromptFromStatus, parseByokGateResponse, type ByokGatePrompt } from '@/lib/byokGate';
import {
  Dossier,
  JobProgressUpdate,
  ICPProfile,
  AccountComparisonResult,
} from '@signalflow/shared';
import {
  Cpu,
  Users,
  TrendingUp,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Scale,
  AlertCircle,
  RefreshCw,
  Building2,
  Target,
  Database,
  Bot,
  Key,
  Lock,
} from 'lucide-react';

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<GtmNavigationTab>('discovery');

  // Search & Recon state
  const [isSearching, setIsSearching] = useState(false);
  const [currentUpdate, setCurrentUpdate] = useState<JobProgressUpdate | undefined>();
  const [history, setHistory] = useState<JobProgressUpdate[]>([]);
  const [dossier, setDossier] = useState<Dossier | null>(null);
  const [comparisonResult, setComparisonResult] = useState<AccountComparisonResult | null>(null);
  const [isComparing, setIsComparing] = useState(false);
  const [comparisonError, setComparisonError] = useState<string | null>(null);

  // Settings & BYOK & Workspace Auth
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [byokGateNotice, setByokGateNotice] = useState<ByokGatePrompt | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUserInfo | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [byokStatus, setByokStatus] = useState<any>({
    apolloConfigured: false,
    hunterConfigured: false,
    tavilyConfigured: false,
    serperConfigured: false,
    firecrawlConfigured: false,
    llmConfigured: false,
    llmReady: false,
    searchReady: false,
    enrichmentReady: false,
    executionReady: false,
    missingCategories: ['llm', 'search', 'enrichment'],
    missingDetails: [],
  });

  const handleRequireByok = (gate?: ByokGatePrompt) => {
    setByokGateNotice(
      gate ||
        buildByokPromptFromStatus(byokStatus) || {
          title: 'BYOK API Keys Required Before Running Agents',
          missingCategories: ['llm', 'search', 'enrichment'],
          missingDetails: [
            byokStatus?.directByokActive || byokStatus?.guildsIntegrationEnabled === false
              ? 'Configure your AI Model key (OpenRouter, OpenAI, or Gemini), Search key (Tavily or Serper), and Enrichment key (Apollo or Hunter) in BYOK Settings.'
              : 'Configure your AI Model key (synced to Guilds Port 8080), Search key (Tavily or Serper), and Enrichment key (Apollo or Hunter) in BYOK Settings.',
          ],
        }
    );
    setSettingsOpen(true);
  };

  // Portfolio A (User Company) state
  const [userPortfolio, setUserPortfolio] = useState<any | null>(null);
  const [isLoadingPortfolio, setIsLoadingPortfolio] = useState(false);

  // Target Pipeline view state (strictly separates latest Guilds run from all persisted rows)
  const [accountsScope, setAccountsScope] = useState<'latest_run' | 'all'>('latest_run');
  const [campaignRefreshToken, setCampaignRefreshToken] = useState(0);
  const [diagnosticsRefreshToken, setDiagnosticsRefreshToken] = useState(0);

  // ICP Strategy state
  const [activeIcp, setActiveIcp] = useState<any | null>(null);
  const [icpVersions, setIcpVersions] = useState<any[]>([]);

  // Fetch initial data
  const fetchStatus = async () => {
    try {
      const res = await fetch('/api/proxy/credentials');
      if (res.ok) {
        const data = await res.json();
        setByokStatus(data);
        if (data?.executionReady) {
          setByokGateNotice(null);
        }
      }
    } catch {
      // Backend may not be running yet
    }
  };

  const fetchUserCompany = async () => {
    setIsLoadingPortfolio(true);
    try {
      const res = await fetch('/api/proxy/portfolio/user-company');
      if (res.ok) {
        const data = await res.json();
        setUserPortfolio(data);
      }
    } catch (err) {
      console.warn('Could not load user company:', err);
    } finally {
      setIsLoadingPortfolio(false);
    }
  };

  const fetchIcpData = async () => {
    try {
      const [icpRes, verRes] = await Promise.allSettled([
        fetch('/api/proxy/icp/active'),
        fetch('/api/proxy/icp/versions'),
      ]);

      if (icpRes.status === 'fulfilled' && icpRes.value.ok) {
        const icpData = await icpRes.value.json();
        setActiveIcp(icpData);
      }

      if (verRes.status === 'fulfilled' && verRes.value.ok) {
        const verData = await verRes.value.json();
        setIcpVersions(verData);
      }
    } catch (err) {
      console.warn('Could not load ICP data:', err);
    }
  };

  const loadWorkspaceBootstrap = async () => {
    await Promise.all([fetchStatus(), fetchUserCompany(), fetchIcpData()]);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/proxy/auth/me');
        if (res.ok) {
          const authInfo = await res.json();
          if (!active) return;
          setAuthRequired(Boolean(authInfo.authRequired));
          setAuthUser(authInfo.user || null);
          if (authInfo.credentials) {
            setByokStatus((prev: any) => ({ ...prev, ...authInfo.credentials }));
          }
          if (authInfo.authRequired && !authInfo.authenticated) {
            setAuthModalOpen(true);
            setAuthChecked(true);
            return;
          }
        }
      } catch {
        // Fallback smoothly for offline/local checks
      }
      if (!active) return;
      setAuthChecked(true);
      await loadWorkspaceBootstrap();
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    await fetch('/api/proxy/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthUser(null);
    setUserPortfolio(null);
    setActiveIcp(null);
    setIcpVersions([]);
    setDossier(null);
    setComparisonResult(null);
    if (authRequired) {
      setAuthModalOpen(true);
    } else {
      await loadWorkspaceBootstrap();
    }
  };

  const handleUpdatePortfolio = async (updated: any) => {
    try {
      const res = await fetch('/api/proxy/portfolio/user-company', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
      if (res.ok) {
        const saved = await res.json();
        setUserPortfolio(saved);
      } else {
        setUserPortfolio(updated);
      }
      await fetchIcpData();
    } catch (err) {
      console.error('Failed to update portfolio:', err);
      setUserPortfolio(updated);
      await fetchIcpData();
    }
  };

  const handleResetPortfolio = async () => {
    if (!confirm('Are you sure you want to reset your company profile to a clean slate?')) return;
    try {
      const res = await fetch('/api/proxy/portfolio/user-company/reset', {
        method: 'POST',
      });
      if (res.ok) {
        setUserPortfolio(null);
        setActiveIcp(null);
        setIcpVersions([]);
      }
    } catch (err) {
      console.error('Failed to reset portfolio:', err);
    }
  };

  const handleSaveIcp = async (updated: any) => {
    try {
      const res = await fetch('/api/proxy/icp/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
      if (res.ok) {
        const saved = await res.json();
        if (saved?.is_active) setActiveIcp(saved);
        await fetchIcpData();
      }
    } catch (err) {
      console.error('Failed to save ICP:', err);
    }
  };

  const handleApproveIcp = async (id: string) => {
    const res = await fetch(`/api/proxy/icp/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (res.ok) {
      const approved = await res.json();
      setActiveIcp(approved);
      await fetchIcpData();
    } else {
      throw new Error(`Failed to approve ICP (HTTP ${res.status})`);
    }
  };

  const handleRejectIcp = async (id: string, reason?: string) => {
    const res = await fetch(`/api/proxy/icp/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    if (res.ok) {
      await fetchIcpData();
    } else {
      throw new Error(`Failed to reject ICP (HTTP ${res.status})`);
    }
  };

  const handleSearch = async (domain: string, icp: Partial<ICPProfile>) => {
    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      handleRequireByok(preGate);
      return;
    }

    setIsSearching(true);
    setDossier(null);
    setComparisonResult(null);
    setComparisonError(null);
    setHistory([]);
    setCurrentUpdate(undefined);

    try {
      const res = await fetch('/api/proxy/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain, icp }),
      });

      const gate = await parseByokGateResponse(res);
      if (gate) {
        setIsSearching(false);
        handleRequireByok(gate);
        return;
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to initiate enrichment job');
      }

      const data = await res.json();
      const jobId = data.jobId;

      const eventSource = new EventSource(`/api/proxy/jobs/${jobId}/stream`);

      eventSource.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as JobProgressUpdate & { result?: Dossier };
          setCurrentUpdate(parsed);
          setHistory((prev) => [...prev, parsed]);

          if (parsed.isFinished) {
            eventSource.close();
            setIsSearching(false);
            if (parsed.result) {
              setDossier(parsed.result);
            } else {
              fetch(`/api/proxy/jobs/${jobId}`)
                .then((r) => r.json())
                .then((job) => {
                  if (job.result) setDossier(job.result);
                });
            }
          }
        } catch (err) {
          console.error('Error parsing SSE event:', err);
        }
      };

      eventSource.onerror = () => {
        eventSource.close();
        let attempts = 0;
        const pollTimer = setInterval(async () => {
          attempts += 1;
          try {
            const jobRes = await fetch(`/api/proxy/jobs/${jobId}`);
            if (jobRes.ok) {
              const job = await jobRes.json();
              if (job.currentStep && job.progressUpdates?.length) {
                setCurrentUpdate(job.progressUpdates[job.progressUpdates.length - 1]);
              }
              if (job.status === 'completed' || job.status === 'failed' || attempts >= 36) {
                clearInterval(pollTimer);
                setIsSearching(false);
                if (job.result) setDossier(job.result);
              }
            } else if (attempts >= 36) {
              clearInterval(pollTimer);
              setIsSearching(false);
            }
          } catch {
            if (attempts >= 36) {
              clearInterval(pollTimer);
              setIsSearching(false);
            }
          }
        }, 2500);
      };
    } catch (err) {
      console.error('Search error:', err);
      setIsSearching(false);
    }
  };

  const handleCompare = async (domains: string[], icp: Partial<ICPProfile>) => {
    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setComparisonError(preGate.missingDetails.join(' '));
      handleRequireByok(preGate);
      return;
    }

    setIsComparing(true);
    setComparisonResult(null);
    setDossier(null);
    setComparisonError(null);

    try {
      const res = await fetch('/api/proxy/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domains, icp }),
      });

      const gate = await parseByokGateResponse(res);
      if (gate) {
        setComparisonError(gate.missingDetails.join(' '));
        handleRequireByok(gate);
        return;
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || errJson.message || 'Comparison failed');
      }

      const data: AccountComparisonResult = await res.json();
      setComparisonResult(data);
    } catch (err: any) {
      console.error('Compare error:', err);
      setComparisonError(err.message || 'Could not complete side-by-side comparison');
    } finally {
      setIsComparing(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFCFF] text-slate-900">
      <Navbar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          setDossier(null);
          setComparisonResult(null);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
        authUser={authUser}
        byokStatus={byokStatus}
      />

      {authChecked && (!authRequired || authUser) && !byokStatus?.executionReady && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 pt-4">
          <div className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-2xs ${
            byokGateNotice
              ? 'bg-rose-50 border-rose-300 text-rose-950'
              : 'bg-amber-50 border-amber-200 text-amber-950'
          }`}>
            <div className="flex items-start gap-2.5">
              <Key className={`h-4 w-4 shrink-0 mt-0.5 ${byokGateNotice ? 'text-rose-600' : 'text-amber-600'}`} />
              <div className="space-y-1">
                <p className="font-bold">
                  {byokGateNotice
                    ? byokGateNotice.title
                    : 'BYOK Required — Agent & Search Actions Are Gated Until Keys Are Configured'}
                </p>
                <p className={byokGateNotice ? 'text-rose-800' : 'text-amber-900'}>
                  {(byokGateNotice?.missingDetails || byokStatus?.missingDetails)?.length
                    ? (byokGateNotice?.missingDetails || byokStatus?.missingDetails).join(' • ')
                    : byokStatus?.directByokActive || byokStatus?.guildsIntegrationEnabled === false
                      ? 'Connect an AI Model key (OpenRouter, OpenAI, or Gemini), Search key (Tavily/Serper), and Enrichment key (Apollo/Hunter) in BYOK Settings before running any mission.'
                      : 'Connect an AI Model key (synced directly into Guilds Port 8080), Search key (Tavily/Serper), and Enrichment key (Apollo/Hunter) in BYOK Settings before running any mission.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-white font-semibold transition-colors ${
                byokGateNotice
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-amber-600 hover:bg-amber-700'
              }`}
            >
              <Key className="h-3.5 w-3.5" />
              <span>Open BYOK Settings</span>
            </button>
          </div>
        </div>
      )}

      {authChecked && authRequired && !authUser ? (
        <main className="flex-1 px-4 sm:px-6 lg:px-8 max-w-2xl mx-auto w-full py-16 text-center space-y-5">
          <div className="inline-flex p-4 rounded-3xl bg-indigo-50 border border-indigo-200 text-indigo-600">
            <Lock className="h-8 w-8" />
          </div>
          <h1 className="text-3xl font-extrabold text-slate-900">Sign In to Launch Your GTM Workspace</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            This live SignalFlow BYOK instance isolates your company profile, ICPs, target accounts, and encrypted API keys per user account.
          </p>
          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md shadow-blue-500/20"
          >
            <span>Sign In or Create Free Workspace</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </main>
      ) : (
        <main className="flex-1 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto w-full py-6">
        {/* TAB 0: AGENT HEALTH CENTER (DIAGNOSTICS FIRST) */}
        {activeTab === 'agent-health' && (
          <div className="animate-fadeIn">
            <AgentHealthCenterView
              userCompany={userPortfolio}
              onGoToCompanyPortfolio={() => setActiveTab('my-company')}
              onGoToIcp={() => setActiveTab('icp-strategy')}
              onApproveIcp={handleApproveIcp}
              onRejectIcp={handleRejectIcp}
              onWorkflowCompleted={() => {
                void fetchUserCompany();
                void fetchIcpData();
              }}
              onRequireByok={handleRequireByok}
              byokStatus={byokStatus}
              refreshToken={diagnosticsRefreshToken}
            />
          </div>
        )}

        {/* TAB 1: USER COMPANY (PORTFOLIO A) */}
        {activeTab === 'my-company' && (
          <div className="animate-fadeIn">
            <PortfolioAView
              portfolio={userPortfolio}
              onUpdatePortfolio={handleUpdatePortfolio}
              onResetPortfolio={handleResetPortfolio}
              onOnboardingComplete={async () => {
                await Promise.all([fetchUserCompany(), fetchIcpData()]);
              }}
              onGoToIcp={() => setActiveTab('icp-strategy')}
              onRequireByok={handleRequireByok}
              byokStatus={byokStatus}
              isLoading={isLoadingPortfolio}
            />
          </div>
        )}

        {/* TAB 2: ICP STRATEGY & VERSIONS */}
        {activeTab === 'icp-strategy' && (
          <div className="animate-fadeIn">
            <IcpStrategyView
              icp={activeIcp}
              versions={icpVersions}
              onSaveIcp={handleSaveIcp}
              onApproveIcp={handleApproveIcp}
              onRejectIcp={handleRejectIcp}
              onGoToSearch={() => setActiveTab('discovery')}
            />
          </div>
        )}

        {/* TAB 3: DISCOVERY & RECON WORKSPACE */}
        {activeTab === 'discovery' && (
          <div className="animate-fadeIn">
            {/* Search Hero & Conversational AI Planner */}
            <SearchHero
              onSearch={handleSearch}
              onCompare={handleCompare}
              onCampaignLaunched={() => {
                setAccountsScope('latest_run');
                setCampaignRefreshToken((t) => t + 1);
                setActiveTab('accounts');
              }}
              onGoToIcp={() => setActiveTab('icp-strategy')}
              onRequireByok={handleRequireByok}
              byokStatus={byokStatus}
              isLoading={isSearching || isComparing}
              userCompany={userPortfolio}
              activeIcp={activeIcp}
            />

            {/* Live SSE Progressive Stepper for Single Searches */}
            {isSearching && (
              <ProgressStepper currentUpdate={currentUpdate} history={history} />
            )}

            {/* Loading State for Side-by-Side Account Comparison */}
            {isComparing && (
              <div className="w-full max-w-2xl mx-auto my-8 p-6 rounded-3xl bg-white border border-blue-200 shadow-xl shadow-blue-500/5 text-center animate-fadeIn space-y-4">
                <div className="inline-flex p-3 rounded-2xl bg-blue-50 text-blue-600 mb-1">
                  <Scale className="h-6 w-6 animate-pulse text-indigo-600" />
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  Running Side-by-Side Account Comparison...
                </h3>
                <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                  Enriching candidate domains, detecting technographics via DNS & web headers, scoring buying intent against your ICP, and ranking prospects.
                </p>
                <div className="w-48 mx-auto bg-slate-100 rounded-full h-1.5 overflow-hidden">
                  <div className="h-full bg-gradient-to-r from-blue-600 to-indigo-600 rounded-full animate-pulse w-3/4" />
                </div>
              </div>
            )}

            {/* Error Alert if comparison failed */}
            {comparisonError && !isComparing && (
              <div className="w-full max-w-2xl mx-auto my-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-3">
                <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-bold">Account Comparison Failed</p>
                  <p>{comparisonError}</p>
                </div>
              </div>
            )}

            {/* Side-by-Side Comparison Matrix */}
            {comparisonResult && !isComparing && !dossier && (
              <ComparisonView
                result={comparisonResult}
                onSelectDossier={(selectedDossier) => setDossier(selectedDossier)}
                onBackToSearch={() => setComparisonResult(null)}
              />
            )}

            {/* Lead Intelligence Dossier View (Single or Drilled-Down) */}
            {dossier && !isSearching && (
              <div className="mt-4 animate-fadeIn">
                <div className="max-w-5xl mx-auto mb-4 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    {comparisonResult ? 'Account Detail from Comparison' : 'Generated Target Dossier (Portfolio B)'}
                  </span>
                  <button
                    onClick={() => setDossier(null)}
                    className="text-xs font-semibold text-sky-700 hover:text-sky-900 px-3 py-1 rounded-lg bg-sky-50 border border-sky-200 transition-colors"
                  >
                    {comparisonResult ? '← Back to Comparison Grid' : '← Back to Search'}
                  </button>
                </div>
                <DossierView dossier={dossier} />
              </div>
            )}

            {/* Empty state feature showcase */}
            {!isSearching && !isComparing && !dossier && !comparisonResult && (
              <div className="w-full max-w-4xl mx-auto my-8 animate-fadeIn">
                <div className="text-center mb-6">
                  <span className="text-xs font-bold text-sky-700 uppercase tracking-wider bg-sky-50 px-3 py-1 rounded-full border border-sky-200">
                    4-Stage GTM Architecture
                  </span>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-2">
                    Evidence-Backed B2B Sales Intelligence
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div
                    onClick={() => setActiveTab('my-company')}
                    className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-card hover:shadow-card-hover transition-all cursor-pointer group"
                  >
                    <div className="h-10 w-10 rounded-2xl bg-sky-50 text-sky-600 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                      <Building2 className="h-5 w-5" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mb-1">
                      Portfolio A: Your Company
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Learns your product features, differentiators, and customer pains to anchor all customer discovery.
                    </p>
                  </div>

                  <div
                    onClick={() => setActiveTab('icp-strategy')}
                    className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-card hover:shadow-card-hover transition-all cursor-pointer group"
                  >
                    <div className="h-10 w-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                      <Target className="h-5 w-5" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mb-1">
                      Stage 2: ICP Strategy
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Configurable buyer personas, stack criteria (Snowflake, BigQuery), and hiring triggers with version history.
                    </p>
                  </div>

                  <div
                    onClick={() => setActiveTab('accounts')}
                    className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-card hover:shadow-card-hover transition-all cursor-pointer group"
                  >
                    <div className="h-10 w-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                      <Database className="h-5 w-5" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mb-1">
                      Stage 5 & 6: Pipeline & Monitoring
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Persistent relational database of researched accounts, weekly change monitoring, and CSV export.
                    </p>
                  </div>

                  <div
                    onClick={() => setActiveTab('agent-workspace')}
                    className="p-5 rounded-3xl bg-white border border-slate-200/90 shadow-card hover:shadow-card-hover transition-all cursor-pointer group"
                  >
                    <div className="h-10 w-10 rounded-2xl bg-purple-50 text-purple-600 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                      <Bot className="h-5 w-5" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mb-1">
                      Guilds Agent Workspace
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Multi-agent orchestration team (Scout, Researcher, Contact, Reviewer) and 13 live MCP tools.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: TARGET PIPELINE & MONITORED ACCOUNTS */}
        {activeTab === 'accounts' && (
          <div className="animate-fadeIn">
            {dossier ? (
              <div>
                <div className="max-w-5xl mx-auto mb-4 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    Inspecting Account from Pipeline
                  </span>
                  <button
                    onClick={() => setDossier(null)}
                    className="text-xs font-semibold text-sky-700 hover:text-sky-900 px-3 py-1 rounded-lg bg-sky-50 border border-sky-200 transition-colors"
                  >
                    ← Back to Target Accounts Table
                  </button>
                </div>
                <DossierView dossier={dossier} />
              </div>
            ) : (
              <AccountsTableView
                onSelectDossier={(selectedDossier) => setDossier(selectedDossier)}
                onGoToSearch={() => setActiveTab('discovery')}
                onRequireByok={handleRequireByok}
                byokStatus={byokStatus}
                initialScope={accountsScope}
                refreshToken={campaignRefreshToken}
              />
            )}
          </div>
        )}

        {/* TAB 5: MULTI-AGENT WORKSPACE (GUILDS INTEGRATION) */}
        {activeTab === 'agent-workspace' && (
          <div className="animate-fadeIn">
            <AgentWorkspaceView
              userCompany={userPortfolio}
              activeIcp={activeIcp}
              onSelectDossier={(selectedDossier) => {
                setDossier(selectedDossier);
                setActiveTab('discovery');
              }}
              onUpdatePortfolio={handleUpdatePortfolio}
              onUpdateIcp={(newIcp) => {
                setActiveIcp(newIcp);
                fetchIcpData();
              }}
              onGoToIcp={() => setActiveTab('icp-strategy')}
              onRequireByok={handleRequireByok}
              byokStatus={byokStatus}
            />
          </div>
        )}
      </main>
      )}

      {/* Workspace Auth Modal */}
      <AuthModal
        isOpen={authModalOpen}
        canClose={!authRequired || Boolean(authUser)}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={async (user) => {
          setAuthUser(user);
          setAuthModalOpen(false);
          setCampaignRefreshToken((t) => t + 1);
          await loadWorkspaceBootstrap();
        }}
      />

      {/* Settings Modal (BYOK) */}
      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        byokStatus={byokStatus}
        onSaveSuccess={() => {
          fetchStatus();
          setDiagnosticsRefreshToken((t) => t + 1);
        }}
      />
    </div>
  );
}
