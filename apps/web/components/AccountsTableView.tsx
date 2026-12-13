'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Building2,
  Globe,
  Users,
  Search,
  Filter,
  Download,
  Eye,
  Bell,
  CheckCircle2,
  Sparkles,
  TrendingUp,
  ShieldCheck,
  RefreshCw,
  ExternalLink,
  ChevronRight,
  Database,
  Briefcase,
  Layers,
  ArrowUpDown,
  Trash2,
  Loader2,
  Bot,
  AlertTriangle,
  Clock,
  Scale,
  Mail,
  Copy,
  Check,
  Send,
} from 'lucide-react';
import { AccountComparisonResult, ContactPerson, Dossier } from '@signalflow/shared';
import { ComparisonView } from './ComparisonView';
import { GuildsRunActivityPanel, type LatestGuildsActivityPayload } from './GuildsRunActivityPanel';
import { buildByokPromptFromStatus, parseByokGateResponse, type ByokGatePrompt } from '@/lib/byokGate';
import { CompanyLogo } from '@/components/CompanyLogo';
import { buildMailtoHref, compactHostLabel, isSafeHttpUrl } from '@/lib/outreachMail';

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return 'Not timestamped';
  const parsed = new Date(iso).getTime();
  if (!Number.isFinite(parsed)) return 'Not timestamped';
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 60) return 'Researched just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Researched ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Researched ${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `Researched ${diffDay}d ago`;
}

interface TargetAccount {
  id: string;
  workspace_id: string;
  campaign_id?: string;
  domain: string;
  name: string;
  industry?: string;
  employee_count?: number;
  employee_range?: string;
  fit_score: number;
  intent_score: number;
  confidence_score: number;
  priority_score: number;
  status: 'DISCOVERED' | 'SAVED' | 'CONTACTED' | 'MONITORED' | 'DISQUALIFIED';
  recommended_angle?: string;
  personalized_outreach?: string;
  research_source?: string;
  workflow_run_id?: string | null;
  company_summary?: string | null;
  headquarters?: string | null;
  logo_url?: string | null;
  provider_diagnostics?: Record<string, any> | null;
  researched_at?: string | null;
  technographics?: any[];
  job_postings?: any[];
  contacts?: any[];
  evidence?: any[];
  scoring_breakdown?: any;
  scoring_explanations?: string[];
  created_at?: string;
}

interface AccountsTableViewProps {
  onSelectDossier: (dossier: Dossier) => void;
  onGoToSearch: () => void;
  onRequireByok?: (gate?: ByokGatePrompt) => void;
  byokStatus?: any;
  initialScope?: 'latest_run' | 'all';
  refreshToken?: number;
}

export const AccountsTableView: React.FC<AccountsTableViewProps> = ({
  onSelectDossier,
  onGoToSearch,
  onRequireByok,
  byokStatus,
  initialScope = 'latest_run',
  refreshToken = 0,
}) => {
  const [accounts, setAccounts] = useState<TargetAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [pipelineScope, setPipelineScope] = useState<'latest_run' | 'all'>(initialScope);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [quickFilter, setQuickFilter] = useState<'ALL' | 'LIKELY_BUYER' | 'HAS_EMAIL'>('ALL');
  const [copiedEmailId, setCopiedEmailId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'priority' | 'recent' | 'fit' | 'intent' | 'name'>(
    initialScope === 'latest_run' ? 'recent' : 'priority'
  );
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [monitoringNotice, setMonitoringNotice] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isComparingBuyers, setIsComparingBuyers] = useState(false);
  const [buyerComparison, setBuyerComparison] = useState<AccountComparisonResult | null>(null);
  const [comparisonError, setComparisonError] = useState<string | null>(null);

  // Real-time live domain research state
  const [auditDomain, setAuditDomain] = useState('');
  const [isAuditing, setIsAuditing] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [activeCampaign, setActiveCampaign] = useState<any | null>(null);
  const [latestRunActivity, setLatestRunActivity] = useState<LatestGuildsActivityPayload | null>(null);
  const [isRefreshingActivity, setIsRefreshingActivity] = useState(false);
  const [reResearchingDomains, setReResearchingDomains] = useState<Record<string, boolean>>({});

  const fetchLatestRunActivity = useCallback(async (silent = false) => {
    if (!silent) setIsRefreshingActivity(true);
    try {
      const res = await fetch('/api/proxy/agents/latest-run');
      if (res.ok) {
        const data: LatestGuildsActivityPayload = await res.json();
        setLatestRunActivity(data);
        if (data.latestCampaign !== undefined) {
          setActiveCampaign(data.latestCampaign);
        }
      }
    } catch {
      // Ignore activity fetch error
    } finally {
      if (!silent) setIsRefreshingActivity(false);
    }
  }, []);

  const fetchLatestCampaign = useCallback(async () => {
    try {
      const res = await fetch('/api/proxy/search/campaigns/latest');
      if (res.ok) {
        const data = await res.json();
        setActiveCampaign(data);
      }
    } catch {
      // Ignore campaign fetch error
    }
  }, []);

  const handleAuditDomain = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!auditDomain.trim()) return;
    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setAuditError(preGate.missingDetails.join(' '));
      onRequireByok?.(preGate);
      return;
    }

    setIsAuditing(true);
    setAuditError(null);
    try {
      const res = await fetch('/api/proxy/targets/audit-domain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: auditDomain.trim(), forceRefresh: true }),
      });
      const gate = await parseByokGateResponse(res);
      if (gate) {
        setAuditError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to research domain');
      }
      const newAcc = await res.json();
      setAuditDomain('');
      setMonitoringNotice(`Researched ${newAcc.name} (${newAcc.domain}) via live Guilds agents (${newAcc.research_source || 'GUILDS_4_AGENT'}).`);
      setTimeout(() => setMonitoringNotice(null), 6000);
      await Promise.all([fetchAccounts(), fetchLatestRunActivity(true)]);
    } catch (err: any) {
      setAuditError(err.message || 'Audit failed');
    } finally {
      setIsAuditing(false);
    }
  };

  const handleReResearchAccount = async (account: TargetAccount) => {
    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setAuditError(preGate.missingDetails.join(' '));
      onRequireByok?.(preGate);
      return;
    }

    setReResearchingDomains((prev) => ({ ...prev, [account.domain]: true }));
    setAuditError(null);
    try {
      const res = await fetch('/api/proxy/targets/audit-domain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: account.domain, name: account.name, forceRefresh: true }),
      });
      const gate = await parseByokGateResponse(res);
      if (gate) {
        setAuditError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Live agent re-research failed');
      }
      const updated = await res.json();
      setMonitoringNotice(
        `Refreshed ${updated.name} (${updated.domain}) with live 4-agent Guilds research (${updated.research_source || 'GUILDS_4_AGENT'}).`
      );
      setTimeout(() => setMonitoringNotice(null), 6000);
      await Promise.all([fetchAccounts(), fetchLatestRunActivity(true)]);
    } catch (err: any) {
      setAuditError(err.message || `Re-research failed for ${account.domain}`);
    } finally {
      setReResearchingDomains((prev) => ({ ...prev, [account.domain]: false }));
    }
  };

  const handleClearAll = async () => {
    if (!window.confirm('Clear all target accounts from PostgreSQL? The database will be clean with 0 accounts.')) return;
    setIsClearing(true);
    try {
      const res = await fetch('/api/proxy/targets', { method: 'DELETE' });
      if (res.ok) {
        setAccounts([]);
        setMonitoringNotice('All target accounts have been wiped from PostgreSQL. Ready for fresh live discoveries.');
        setTimeout(() => setMonitoringNotice(null), 5000);
      }
    } catch (err) {
      console.error('Failed to clear targets:', err);
    } finally {
      setIsClearing(false);
    }
  };

  const fetchAccounts = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('scope', pipelineScope);
      params.set('sort', sortBy === 'recent' ? 'recent' : 'priority');
      if (statusFilter !== 'ALL') {
        params.set('status', statusFilter);
      }
      const res = await fetch(`/api/proxy/targets?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setAccounts(data);
        setSelectedIds((prev) => prev.filter((id) => data.some((a: TargetAccount) => a.id === id)));
      }
    } catch (err) {
      console.error('Failed to fetch accounts:', err);
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [statusFilter, pipelineScope, sortBy]);

  useEffect(() => {
    setPipelineScope(initialScope);
    if (initialScope === 'latest_run') {
      setSortBy('recent');
      setSortOrder('desc');
    }
    setBuyerComparison(null);
  }, [initialScope, refreshToken]);

  useEffect(() => {
    fetchAccounts();
    fetchLatestCampaign();
    fetchLatestRunActivity();
  }, [fetchAccounts, fetchLatestCampaign, fetchLatestRunActivity, refreshToken]);

  useEffect(() => {
    const hasActiveGuildsRun = Boolean(
      latestRunActivity?.guildsWorkspace?.runs?.some((r) => r.status === 'active')
    );
    const hasRunningCampaign = Boolean(
      activeCampaign && ['APPROVED', 'RUNNING'].includes(activeCampaign.status)
    );
    if (!hasRunningCampaign && !hasActiveGuildsRun) return;
    const timer = setInterval(() => {
      void fetchLatestCampaign();
      void fetchLatestRunActivity(true);
      void fetchAccounts(true);
    }, 4000);
    return () => clearInterval(timer);
  }, [activeCampaign, latestRunActivity, fetchLatestCampaign, fetchLatestRunActivity, fetchAccounts]);

  const handleStatusChange = async (accountId: string, newStatus: TargetAccount['status']) => {
    try {
      const res = await fetch(`/api/proxy/targets/${accountId}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (res.ok) {
        setAccounts((prev) =>
          prev.map((acc) => (acc.id === accountId ? { ...acc, status: newStatus } : acc))
        );
      }
    } catch (err) {
      console.error('Failed to update status:', err);
    }
  };

  const handleSetMonitoring = async (account: TargetAccount) => {
    try {
      const res = await fetch('/api/proxy/monitoring/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: account.id,
          frequency: 'WEEKLY',
          notes: `Weekly automated watch for ${account.name} (Data platform & hiring changes)`,
        }),
      });

      if (res.ok) {
        setAccounts((prev) =>
          prev.map((acc) => (acc.id === account.id ? { ...acc, status: 'MONITORED' } : acc))
        );
        setMonitoringNotice(`Weekly monitoring enabled for ${account.name}. Alerts will trigger on new data jobs or tech additions.`);
        setTimeout(() => setMonitoringNotice(null), 5000);
      }
    } catch (err) {
      console.error('Failed to set monitoring schedule:', err);
    }
  };

  const normalizeContactsForAccount = (account: TargetAccount): ContactPerson[] =>
    (account.contacts || [])
      .filter((contact: any) => contact.fullName || contact.full_name || contact.email)
      .map((c: any) => {
        let contactPoints: ContactPerson['contactPoints'] = [];
        if (Array.isArray(c.contactPoints) && c.contactPoints.length > 0) {
          contactPoints = c.contactPoints;
        } else if (c.email) {
          contactPoints = [
            {
              type: 'email' as const,
              value: c.email,
              verificationStatus:
                String(c.email_status || c.verificationStatus || '').toLowerCase() === 'verified'
                  ? 'verified'
                  : 'unverified',
              source: c.source_provider || c.source || 'Source not reported',
            },
          ];
        }

        return {
          id: c.id || `contact_${Math.random().toString(36).substring(2, 7)}`,
          companyDomain: account.domain,
          fullName: c.fullName || c.full_name || 'Decision Maker',
          title: c.title || 'Title not reported',
          linkedinUrl: c.linkedinUrl || c.linkedin_url || undefined,
          contactPoints,
          confidenceScore: c.confidenceScore ?? c.confidence_score,
        };
      });

  const extractOutreachDraft = (
    account: TargetAccount
  ): { subject: string; hook: string; body: string; callToAction: string } | undefined => {
    if (!account.personalized_outreach) return undefined;
    try {
      const candidate = JSON.parse(account.personalized_outreach);
      if (candidate && typeof candidate === 'object' && candidate.body) {
        return {
          subject: candidate.subject || `Outreach for ${account.name}`,
          hook: candidate.hook || account.recommended_angle || '',
          body: candidate.body,
          callToAction: candidate.callToAction || 'Open to a brief intro call?',
        };
      }
    } catch {
      return {
        subject: `Follow-up for ${account.name}`,
        hook: account.recommended_angle || 'Review company research before reaching out.',
        body: account.personalized_outreach,
        callToAction: 'Would you be open to a brief conversation?',
      };
    }
    return undefined;
  };

  const convertAccountToDossier = (account: TargetAccount): Dossier => {
    const normalizedContacts = normalizeContactsForAccount(account);

    // Map both job postings and evidence into signals
    const signals = [
      ...(account.job_postings || []).map((j: any) => ({
        id: j.id || `job_${Math.random().toString(36).substring(2, 7)}`,
        type: 'HIRING' as const,
        title: `Hiring: ${j.title}`,
        summary: j.description_snippet || j.descriptionSnippet || `Open position in ${j.department || 'Engineering'}`,
        sourceUrl: j.external_url || j.url || `https://${account.domain}/careers`,
        publisher: j.ats_platform || j.platform || 'Greenhouse ATS',
        publishedAt: j.posted_at || j.postedAt || new Date().toISOString(),
        discoveredAt: j.detected_at || j.detectedAt || new Date().toISOString(),
        confidence: 95,
        relevanceScore: 90,
      })),
      ...(account.evidence || []).map((e: any) => ({
        id: e.id || `ev_${Math.random().toString(36).substring(2, 7)}`,
        type: (e.signal_type || e.type || 'NEWS') as any,
        title: e.title || `Market Signal for ${account.name}`,
        summary: e.summary || e.title,
        sourceUrl: e.source_url || e.sourceUrl || e.url || `https://${account.domain}`,
        publisher: e.publisher || e.source_provider || account.name,
        publishedAt: e.published_at || e.publishedAt || new Date().toISOString(),
        discoveredAt: e.discovered_at || new Date().toISOString(),
        confidence: Math.round((Number(e.confidence) > 1 ? Number(e.confidence) / 100 : Number(e.confidence) || 0.9) * 100),
        relevanceScore: 85,
      })),
    ];

    const parsedColdEmail = extractOutreachDraft(account);
    const companyLinks = account.provider_diagnostics?.companyLinks || {};

    return {
      company: {
        id: account.id,
        domain: account.domain,
        name: account.name,
        industry: account.industry,
        employeeCount: account.employee_count,
        employeeRange: account.employee_range,
        headquarters: account.headquarters ? { city: account.headquarters } : undefined,
        logoUrl: isSafeHttpUrl(account.logo_url || companyLinks.logoUrl) || undefined,
        linkedinUrl: isSafeHttpUrl(companyLinks.linkedinUrl) || undefined,
        twitterUrl: isSafeHttpUrl(companyLinks.twitterUrl) || undefined,
        websiteUrl: isSafeHttpUrl(companyLinks.websiteUrl) || `https://${account.domain}`,
        description: account.company_summary || undefined,
      },
      contacts: normalizedContacts,
      technographics: (account.technographics || [])
        .filter((technology: any) =>
          (technology.technology_name || technology.name) &&
          (technology.detection_method || technology.detectedVia)
        )
        .map((t: any) => ({
        id: t.id || `tech_${Math.random().toString(36).substring(2, 7)}`,
        name: t.technology_name || t.name,
        category: (t.category || 'Other') as any,
        status: 'Observed' as const,
        detectedVia: (t.detection_method || t.detectedVia) as any,
        evidence: t.evidence_snippet || t.evidence || 'Evidence not provided',
        confidenceScore: t.confidence_score ?? t.confidenceScore,
        lastSeenAt: t.detected_at || t.lastSeenAt,
      })),
      signals,
      scores: {
        icpFitScore: account.fit_score,
        buyingIntentScore: account.intent_score,
        dataConfidenceScore: account.confidence_score,
        priorityScore: account.priority_score,
        fitBreakdown: {
          ...(account.scoring_breakdown?.fitBreakdown || {}),
          notes: account.scoring_breakdown?.fitNotes || account.scoring_explanations || [],
        },
        intentBreakdown: {
          rawSignalCount: signals.length,
          decayedPoints: account.intent_score,
          topSignals: [],
          notes: account.scoring_breakdown?.intentNotes || [],
        },
        confidenceBreakdown: {
          verifiedEmailRatio: normalizedContacts.length > 0
            ? normalizedContacts.filter((contact: any) =>
              contact.contactPoints.some((point: any) => point.type === 'email' && point.verificationStatus === 'verified')
            ).length / normalizedContacts.length
            : undefined,
          notes: account.scoring_breakdown?.confidenceNotes || [],
        },
        recommendedAngle: account.recommended_angle || 'No outreach recommendation is available.',
        suggestedColdEmail: parsedColdEmail,
        calculatedAt: account.researched_at || account.created_at || new Date().toISOString(),
        scoringVersion: account.research_source === 'GUILDS_4_AGENT' ? 'guilds-4agent-v2' : 'v2.0-deterministic',
      },
      generatedAt: account.researched_at || account.created_at || new Date().toISOString(),
      researchSource: account.research_source || 'LEGACY_UNVERIFIED',
      workflowRunId: account.workflow_run_id || undefined,
      providerDiagnostics: account.provider_diagnostics || undefined,
      researchedAt: account.researched_at || account.created_at || undefined,
    };
  };

  const isLikelyBuyerAccount = (a: TargetAccount) =>
    a.priority_score >= 70 || a.fit_score >= 75;

  const accountHasEmail = (a: TargetAccount) =>
    normalizeContactsForAccount(a).some((c) =>
      c.contactPoints.some((cp) => cp.type === 'email' && Boolean(cp.value))
    );

  // Filter & Search
  const filteredAccounts = accounts.filter((a) => {
    if (quickFilter === 'LIKELY_BUYER' && !isLikelyBuyerAccount(a)) return false;
    if (quickFilter === 'HAS_EMAIL' && !accountHasEmail(a)) return false;
    const q = searchQuery.toLowerCase();
    if (!q) return true;
    const matchName = (a.name || '').toLowerCase().includes(q);
    const matchDomain = (a.domain || '').toLowerCase().includes(q);
    const matchIndustry = (a.industry || '').toLowerCase().includes(q);
    const matchTech = (a.technographics || []).some((t: any) =>
      (t.technology_name || t.name || '').toLowerCase().includes(q)
    );
    return matchName || matchDomain || matchIndustry || matchTech;
  });

  const likelyBuyerCount = accounts.filter(isLikelyBuyerAccount).length;
  const withEmailCount = accounts.filter(accountHasEmail).length;

  // Sort
  const sortedAccounts = [...filteredAccounts].sort((a, b) => {
    let diff = 0;
    if (sortBy === 'priority') diff = a.priority_score - b.priority_score;
    else if (sortBy === 'recent') {
      diff =
        new Date(a.researched_at || a.created_at || 0).getTime() -
        new Date(b.researched_at || b.created_at || 0).getTime();
    } else if (sortBy === 'fit') diff = a.fit_score - b.fit_score;
    else if (sortBy === 'intent') diff = a.intent_score - b.intent_score;
    else if (sortBy === 'name') diff = a.name.localeCompare(b.name);
    return sortOrder === 'desc' ? -diff : diff;
  });

  const handleToggleSelectAll = () => {
    if (sortedAccounts.length === 0) return;
    if (selectedIds.length === sortedAccounts.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(sortedAccounts.map((a) => a.id));
    }
  };

  const handleToggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleCompareBuyers = async () => {
    const candidateIds =
      selectedIds.length >= 2
        ? selectedIds
        : sortedAccounts.slice(0, 8).map((a) => a.id);

    if (candidateIds.length === 0) return;

    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setComparisonError(preGate.missingDetails.join(' '));
      onRequireByok?.(preGate);
      return;
    }

    setIsComparingBuyers(true);
    setComparisonError(null);
    try {
      const res = await fetch('/api/proxy/targets/compare-buyers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountIds: candidateIds,
          scope: pipelineScope,
          campaignId: pipelineScope === 'latest_run' ? activeCampaign?.id : undefined,
        }),
      });
      const gate = await parseByokGateResponse(res);
      if (gate) {
        setComparisonError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to compare buyer readiness');
      }
      const data: AccountComparisonResult = await res.json();
      setBuyerComparison(data);
    } catch (err: any) {
      setComparisonError(err.message || 'Buyer comparison failed');
    } finally {
      setIsComparingBuyers(false);
    }
  };

  const highPriorityCount = accounts.filter((a) => a.priority_score >= 75).length;
  const monitoredCount = accounts.filter((a) => a.status === 'MONITORED').length;
  const savedCount = accounts.filter((a) => a.status === 'SAVED').length;

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Alert Notification */}
      {monitoringNotice && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-between shadow-sm animate-fadeIn">
          <div className="flex items-center space-x-3">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
            <p className="text-xs font-medium">{monitoringNotice}</p>
          </div>
          <button
            onClick={() => setMonitoringNotice(null)}
            className="text-xs font-semibold text-emerald-700 hover:text-emerald-900"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Persistent Latest Guilds Run, 4-Agent Trace & Guilds Workspace Chats */}
      {pipelineScope === 'latest_run' && latestRunActivity && (
        <GuildsRunActivityPanel
          data={latestRunActivity}
          isRefreshing={isRefreshingActivity}
          onRefresh={() => {
            void fetchLatestRunActivity();
            void fetchAccounts(true);
          }}
        />
      )}

      {/* Live Agent Target Discovery & Recon Bar */}
      <div className="bg-gradient-to-r from-sky-50 via-indigo-50/60 to-white rounded-2xl border border-sky-200/80 p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start space-x-3.5">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-sky-500/20">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h4 className="text-sm font-bold text-slate-900">Live Agent Target Discovery</h4>
                <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 text-[10px] font-bold uppercase tracking-wider">
                  Real-Time
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Enter any company domain to execute live multi-agent MCP probes (DNS, ATS job boards, Tavily signals), score the prospect, and store to PostgreSQL.
              </p>
            </div>
          </div>

          <form onSubmit={handleAuditDomain} className="flex items-center gap-2.5 w-full lg:w-auto">
            <div className="relative flex-1 lg:w-72">
              <Globe className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={auditDomain}
                onChange={(e) => setAuditDomain(e.target.value)}
                placeholder="Domain e.g. stripe.com or linear.app"
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 font-medium"
              />
            </div>
            <button
              type="submit"
              disabled={isAuditing || !auditDomain.trim()}
              className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 active:bg-sky-700 text-white text-xs font-semibold flex items-center space-x-2 shadow-sm transition-all disabled:opacity-50 whitespace-nowrap"
            >
              {isAuditing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Agents Running...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Run Live Agent</span>
                </>
              )}
            </button>
          </form>
        </div>
        {auditError && (
          <p className="text-xs text-rose-600 mt-2 font-medium">⚠️ Error: {auditError}</p>
        )}
      </div>

      {/* Top Metrics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-white border border-slate-200/90 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-500 uppercase">Total Accounts</span>
            <Database className="h-4 w-4 text-sky-500" />
          </div>
          <p className="text-2xl font-black text-slate-900">{accounts.length}</p>
          <p className="text-[11px] text-slate-500 mt-1">Researched in PostgreSQL</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200/90 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-500 uppercase">High Priority Leads</span>
            <TrendingUp className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="text-2xl font-black text-emerald-600">{highPriorityCount}</p>
          <p className="text-[11px] text-slate-500 mt-1">Priority Score ≥ 75%</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200/90 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-500 uppercase">Monitored Accounts</span>
            <Bell className="h-4 w-4 text-indigo-500" />
          </div>
          <p className="text-2xl font-black text-indigo-600">{monitoredCount}</p>
          <p className="text-[11px] text-slate-500 mt-1">Active weekly change watchers</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200/90 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-500 uppercase">Saved Opportunities</span>
            <Sparkles className="h-4 w-4 text-amber-500" />
          </div>
          <p className="text-2xl font-black text-amber-600">{savedCount}</p>
          <p className="text-[11px] text-slate-500 mt-1">Approved for sales outreach</p>
        </div>
      </div>

      {/* Scope Switcher: Latest Guilds Run vs All Saved (PostgreSQL) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200/80">
            <button
              type="button"
              onClick={() => {
                setPipelineScope('latest_run');
                setSortBy('recent');
                setSortOrder('desc');
                setBuyerComparison(null);
              }}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                pipelineScope === 'latest_run'
                  ? 'bg-white text-sky-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              <span>Latest Guilds Run</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPipelineScope('all');
                setSortBy('priority');
                setSortOrder('desc');
                setBuyerComparison(null);
              }}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                pipelineScope === 'all'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              <span>All Saved (PostgreSQL)</span>
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            {pipelineScope === 'latest_run'
              ? 'Showing companies discovered/audited in your latest Guilds agent run — separated from older saved rows.'
              : 'Showing the complete persisted history in PostgreSQL.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleCompareBuyers}
          disabled={isComparingBuyers || sortedAccounts.length === 0}
          className="inline-flex items-center justify-center space-x-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-sm shadow-indigo-600/20 transition-all disabled:opacity-45 shrink-0"
        >
          {isComparingBuyers ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Comparing Buyers...</span>
            </>
          ) : (
            <>
              <Scale className="h-3.5 w-3.5" />
              <span>
                {selectedIds.length >= 2
                  ? `Compare & Explain Selected (${selectedIds.length})`
                  : 'Compare & Explain Best Buyers'}
              </span>
            </>
          )}
        </button>
      </div>

      {comparisonError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{comparisonError}</span>
        </div>
      )}

      {buyerComparison ? (
        <ComparisonView
          result={buyerComparison}
          onSelectDossier={onSelectDossier}
          onBackToSearch={() => setBuyerComparison(null)}
          backLabel="← Back to Target Pipeline"
        />
      ) : (
        <>
          {/* Control Bar: Search, Filters, Sort, CSV Export */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-4 sm:p-5 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
            {/* Search Input */}
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search accounts by company, domain, tech stack..."
                className="w-full pl-10 pr-4 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition-all"
              />
            </div>

            {/* Status & Sort Controls */}
            <div className="flex flex-wrap items-center gap-1.5 pb-1 md:pb-0">
              {['ALL', 'SAVED', 'MONITORED', 'DISCOVERED'].map((st) => (
                <button
                  key={st}
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${statusFilter === st
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/80'
                    }`}
                >
                  {st === 'ALL' ? 'All Accounts' : st.charAt(0) + st.slice(1).toLowerCase()}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setQuickFilter((f) => (f === 'LIKELY_BUYER' ? 'ALL' : 'LIKELY_BUYER'))}
                className={`inline-flex items-center space-x-1 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all whitespace-nowrap ${
                  quickFilter === 'LIKELY_BUYER'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                    : 'bg-emerald-50/70 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                <span>High Fit / Likely Buyers ({likelyBuyerCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setQuickFilter((f) => (f === 'HAS_EMAIL' ? 'ALL' : 'HAS_EMAIL'))}
                className={`inline-flex items-center space-x-1 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all whitespace-nowrap ${
                  quickFilter === 'HAS_EMAIL'
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : 'bg-indigo-50/70 hover:bg-indigo-100 text-indigo-800 border-indigo-200'
                }`}
              >
                <Mail className="h-3 w-3" />
                <span>Has Email ({withEmailCount})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSortBy((prev) => (prev === 'recent' ? 'priority' : 'recent'));
                  setSortOrder('desc');
                }}
                className={`inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all whitespace-nowrap ${
                  sortBy === 'recent'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200/80'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>{sortBy === 'recent' ? 'Sort: Recently Researched' : 'Sort: Priority Score'}</span>
              </button>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center space-x-2">
              <button
                onClick={() => void fetchAccounts()}
                className="p-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 transition-colors"
                title="Refresh accounts"
              >
                <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
              </button>

              <button
                onClick={handleClearAll}
                disabled={isClearing || accounts.length === 0}
                className="flex items-center space-x-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/90 text-xs font-semibold transition-all disabled:opacity-40"
                title="Wipe all target accounts from database"
              >
                {isClearing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                <span>Clear DB</span>
              </button>

              <a
                href="/api/proxy/targets/export"
                download="signalflow_gtm_leads.csv"
                className="flex items-center space-x-2 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-sm transition-all"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </a>
            </div>
          </div>

          {/* Target Accounts Table */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
            {isLoading ? (
              <div className="py-20 flex flex-col items-center justify-center text-slate-400">
                <RefreshCw className="h-8 w-8 animate-spin text-sky-500 mb-3" />
                <p className="text-xs font-medium">Loading researched target company portfolios...</p>
              </div>
            ) : sortedAccounts.length === 0 ? (
              <div className="py-20 text-center px-4">
                <div className="inline-flex p-3 rounded-2xl bg-sky-50 text-sky-600 mb-3">
                  <Building2 className="h-6 w-6" />
                </div>
                <h3 className="text-sm font-bold text-slate-900 mb-1">
                  {searchQuery
                    ? 'No Matching Accounts'
                    : pipelineScope === 'latest_run'
                    ? activeCampaign && ['APPROVED', 'RUNNING'].includes(activeCampaign.status)
                      ? 'Researching Target Companies via 4 Guilds Agents...'
                      : 'No Target Accounts Saved in Latest Run Yet'
                    : 'PostgreSQL Database is Clean (0 Accounts)'}
                </h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto mb-5 leading-relaxed">
                  {searchQuery
                    ? `No accounts matching "${searchQuery}". Try adjusting your search term.`
                    : pipelineScope === 'latest_run'
                    ? activeCampaign?.status === 'FAILED' && activeCampaign?.error_message
                      ? `Latest campaign failed: ${activeCampaign.error_message} Check the Guilds Run panel above for agent details or switch to All Saved (PostgreSQL).`
                      : 'Launch a natural-language campaign or run the Live Agent bar above to see freshly researched companies here, or switch to All Saved (PostgreSQL).'
                    : 'No accounts persisted yet. Enter any company domain above or launch natural-language discovery to run real-time research.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  {pipelineScope === 'latest_run' && !searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setPipelineScope('all');
                        setSortBy('priority');
                      }}
                      className="inline-flex items-center space-x-2 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-all"
                    >
                      <Database className="h-3.5 w-3.5" />
                      <span>View All Saved (PostgreSQL)</span>
                    </button>
                  )}
                  <button
                    onClick={onGoToSearch}
                    className="inline-flex items-center space-x-2 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-sm transition-all"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Launch Conversational Search</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/75 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <th className="py-3 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          aria-label="Select all visible target companies"
                          checked={sortedAccounts.length > 0 && selectedIds.length === sortedAccounts.length}
                          onChange={handleToggleSelectAll}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                      </th>
                      <th className="py-3 px-4">Company &amp; Links</th>
                  <th className="py-3 px-4">Industry & Size</th>
                  <th
                    className="py-3 px-4 cursor-pointer hover:text-slate-900"
                    onClick={() => {
                      if (sortBy === 'priority') setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortBy('priority');
                        setSortOrder('desc');
                      }
                    }}
                  >
                    <div className="flex items-center space-x-1">
                      <span>Priority Score</span>
                      <ArrowUpDown className="h-3 w-3 text-slate-400" />
                    </div>
                  </th>
                  <th className="py-3 px-4">Fit / Intent</th>
                  <th className="py-3 px-4">Observed Stack</th>
                  <th className="py-3 px-4">Hiring Signals</th>
                  <th className="py-3 px-4">Decision Makers &amp; Email</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {sortedAccounts.map((account) => {
                  const detectedTechNames = (account.technographics || [])
                    .map((t: any) => t.technology_name || t.name)
                    .slice(0, 3);
                  const likelyBuyer = isLikelyBuyerAccount(account);
                  const companyLinks = account.provider_diagnostics?.companyLinks || {};
                  const websiteLink = isSafeHttpUrl(companyLinks.websiteUrl) || `https://${account.domain}`;
                  const linkedinLink = isSafeHttpUrl(companyLinks.linkedinUrl);
                  const topJobLink = isSafeHttpUrl(account.job_postings?.[0]?.external_url || account.job_postings?.[0]?.url);
                  const topSourceUrl = isSafeHttpUrl(
                    account.evidence?.[0]?.source_url || account.evidence?.[0]?.sourceUrl || account.evidence?.[0]?.url
                  );
                  const draft = extractOutreachDraft(account);
                  const accountContacts = normalizeContactsForAccount(account);
                  const emailContacts = accountContacts.filter((c) =>
                    c.contactPoints.some((cp) => cp.type === 'email' && Boolean(cp.value))
                  );
                  const buyerPersonas: string[] = Array.isArray(account.provider_diagnostics?.buyerPersonas)
                    ? account.provider_diagnostics.buyerPersonas.slice(0, 3)
                    : [];

                  return (
                    <tr
                      key={account.id}
                      className={`hover:bg-slate-50/70 transition-colors group ${
                        likelyBuyer ? 'bg-emerald-50/20' : ''
                      }`}
                    >
                      {/* Selection Checkbox */}
                      <td className="py-3.5 px-3 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Select ${account.name || account.domain}`}
                          checked={selectedIds.includes(account.id)}
                          onChange={() => handleToggleSelectOne(account.id)}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                      </td>

                      {/* Company Logo, Name & Verified Links */}
                      <td className="py-3.5 px-4 max-w-[300px]">
                        <div className="flex items-start space-x-3">
                          <CompanyLogo
                            name={account.name}
                            domain={account.domain}
                            logoUrl={account.logo_url || companyLinks.logoUrl}
                            size="md"
                          />
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center flex-wrap gap-1.5">
                              <span className="font-bold text-slate-900">{account.name}</span>
                              {likelyBuyer && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[9px] font-bold">
                                  <Sparkles className="h-2.5 w-2.5" /> Likely Buyer
                                </span>
                              )}
                            </div>

                            {/* Badges row */}
                            <div className="flex items-center flex-wrap gap-1">
                              <span className="text-[11px] text-slate-500 font-mono">{account.domain}</span>
                              {account.research_source === 'GUILDS_4_AGENT' ? (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold">
                                  <Bot className="h-2.5 w-2.5" /> Guilds Verified
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[9px] font-semibold">
                                  <AlertTriangle className="h-2.5 w-2.5" /> Needs Refresh
                                </span>
                              )}
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[9px] font-medium">
                                <Clock className="h-2.5 w-2.5" />
                                {formatRelativeTime(account.researched_at || account.created_at)}
                              </span>
                            </div>

                            {account.recommended_angle && (
                              <p className="text-[10px] text-slate-600 line-clamp-1" title={account.recommended_angle}>
                                {account.recommended_angle}
                              </p>
                            )}

                            {/* Inline External Links */}
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              <a
                                href={websiteLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[9px] font-semibold"
                              >
                                <Globe className="h-2.5 w-2.5" />
                                <span>Site</span>
                              </a>
                              {linkedinLink && (
                                <a
                                  href={linkedinLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[9px] font-semibold"
                                >
                                  <ExternalLink className="h-2.5 w-2.5" />
                                  <span>LinkedIn</span>
                                </a>
                              )}
                              {topJobLink && (
                                <a
                                  href={topJobLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[9px] font-semibold"
                                >
                                  <Briefcase className="h-2.5 w-2.5" />
                                  <span>Job</span>
                                </a>
                              )}
                              {topSourceUrl && (
                                <a
                                  href={topSourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[9px] font-semibold"
                                  title={topSourceUrl}
                                >
                                  <ExternalLink className="h-2.5 w-2.5" />
                                  <span>{compactHostLabel(topSourceUrl)}</span>
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Industry & Size */}
                      <td className="py-3.5 px-4 text-slate-600">
                        <p className="font-medium text-slate-800">{account.industry || 'Industry not reported'}</p>
                        <p className="text-[11px] text-slate-500">
                          {account.employee_count
                            ? `${account.employee_count.toLocaleString()} employees`
                            : account.employee_range || 'Employee count not reported'}
                        </p>
                      </td>

                      {/* Priority Score */}
                      <td className="py-3.5 px-4">
                        <div className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full text-xs font-black border tracking-tight shadow-2xs"
                          style={{
                            backgroundColor: account.priority_score >= 75 ? '#ECFDF5' : '#F0F9FF',
                            color: account.priority_score >= 75 ? '#047857' : '#0369A1',
                            borderColor: account.priority_score >= 75 ? '#A7F3D0' : '#BAE6FD',
                          }}
                        >
                          <TrendingUp className="h-3.5 w-3.5" />
                          <span>{account.priority_score}%</span>
                        </div>
                      </td>

                      {/* Fit / Intent Sub-scores */}
                      <td className="py-3.5 px-4">
                        <div className="text-[11px] space-y-1">
                          <div className="flex items-center space-x-1 text-slate-600">
                            <span className="font-semibold text-slate-500">Fit:</span>
                            <span className="font-mono font-bold text-slate-800">{account.fit_score}%</span>
                          </div>
                          <div className="flex items-center space-x-1 text-slate-600">
                            <span className="font-semibold text-slate-500">Intent:</span>
                            <span className="font-mono font-bold text-emerald-600">{account.intent_score}%</span>
                          </div>
                        </div>
                      </td>

                      {/* Observed Technographics */}
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {detectedTechNames.length > 0 ? (
                            detectedTechNames.map((tech: string, i: number) => (
                              <span
                                key={i}
                                className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-medium border border-slate-200/60"
                              >
                                {tech}
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-slate-400">No technologies reported</span>
                          )}
                        </div>
                      </td>

                      {/* Hiring Signals */}
                      <td className="py-3.5 px-4">
                        {account.job_postings && account.job_postings.length > 0 ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                              {account.job_postings.length} Active Data Job{account.job_postings.length > 1 ? 's' : ''}
                            </span>
                            <p className="text-[10px] text-slate-500 line-clamp-1">
                              {account.job_postings[0].title}
                            </p>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">No job postings reported</span>
                        )}
                      </td>

                      {/* Decision Makers & Direct Email */}
                      <td className="py-3.5 px-4 max-w-[260px]">
                        {emailContacts.length > 0 ? (
                          <div className="space-y-1.5">
                            {emailContacts.slice(0, 2).map((c, idx) => {
                              const emailPt = c.contactPoints.find((cp) => cp.type === 'email');
                              const emailAddr = emailPt?.value || '';
                              const cLinkedin = isSafeHttpUrl(c.linkedinUrl);
                              const copyKey = `${account.id}:${emailAddr}`;
                              return (
                                <div key={idx} className="rounded-lg bg-slate-50 border border-slate-200/80 p-1.5 space-y-1">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="font-semibold text-slate-900 text-[11px] truncate">{c.fullName}</span>
                                    {cLinkedin && (
                                      <a
                                        href={cLinkedin}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[9px] font-semibold text-blue-600 hover:underline shrink-0"
                                      >
                                        in
                                      </a>
                                    )}
                                  </div>
                                  <p className="text-[10px] text-slate-500 truncate">{c.title}</p>
                                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                    <span className="font-mono text-[10px] text-sky-700 truncate max-w-[140px]" title={emailAddr}>
                                      {emailAddr}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        navigator.clipboard.writeText(emailAddr);
                                        setCopiedEmailId(copyKey);
                                        setTimeout(() => setCopiedEmailId(null), 1600);
                                      }}
                                      className="p-0.5 text-slate-400 hover:text-sky-700"
                                      title="Copy email"
                                    >
                                      {copiedEmailId === copyKey ? (
                                        <Check className="h-2.5 w-2.5 text-emerald-600" />
                                      ) : (
                                        <Copy className="h-2.5 w-2.5" />
                                      )}
                                    </button>
                                    <a
                                      href={buildMailtoHref({
                                        to: emailAddr,
                                        subject: draft?.subject,
                                        hook: draft?.hook || account.recommended_angle,
                                        body: draft?.body,
                                        callToAction: draft?.callToAction,
                                        companyName: account.name,
                                      })}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[9px] font-bold"
                                      title="Open in your mail client pre-filled with AI pitch"
                                    >
                                      <Send className="h-2.5 w-2.5" />
                                      <span>Email</span>
                                    </a>
                                  </div>
                                </div>
                              );
                            })}
                            {account.status !== 'CONTACTED' && (
                              <button
                                type="button"
                                onClick={() => handleStatusChange(account.id, 'CONTACTED')}
                                className="text-[10px] font-semibold text-emerald-700 hover:text-emerald-900 hover:underline"
                              >
                                Mark Contacted
                              </button>
                            )}
                          </div>
                        ) : buyerPersonas.length > 0 ? (
                          <div className="space-y-1">
                            <span className="text-[9px] font-bold uppercase text-slate-400 block">
                              Target Personas (No email API hit)
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {buyerPersonas.map((p, i) => (
                                <span key={i} className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-semibold">
                                  {p}
                                </span>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">No emails found</span>
                        )}
                      </td>

                      {/* Status Selector */}
                      <td className="py-3.5 px-4">
                        <select
                          value={account.status}
                          onChange={(e) => handleStatusChange(account.id, e.target.value as any)}
                          className="text-xs font-semibold py-1 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                        >
                          <option value="DISCOVERED">Discovered</option>
                          <option value="SAVED">Saved</option>
                          <option value="MONITORED">Monitored</option>
                          <option value="CONTACTED">Contacted</option>
                          <option value="DISQUALIFIED">Disqualified</option>
                        </select>
                      </td>

                      {/* Action Buttons */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end space-x-1.5">
                          <button
                            onClick={() => handleReResearchAccount(account)}
                            disabled={Boolean(reResearchingDomains[account.domain])}
                            className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition-colors disabled:opacity-50"
                            title="Re-Research Live via Guilds Agents"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${
                                reResearchingDomains[account.domain] ? 'animate-spin' : ''
                              }`}
                            />
                          </button>

                          <button
                            onClick={() => onSelectDossier(convertAccountToDossier(account))}
                            className="p-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 transition-colors"
                            title="Inspect Deep Dossier"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>

                          <button
                            onClick={() => handleSetMonitoring(account)}
                            className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition-colors"
                            title="Set Weekly Monitoring"
                          >
                            <Bell className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
