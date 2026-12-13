'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Sparkles,
  ShieldCheck,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Play,
  RefreshCw,
  Clock,
  Eye,
  Check,
  AlertCircle,
  Zap,
  ShieldAlert,
  Wrench,
  Workflow,
  ArrowRight,
} from 'lucide-react';
import { buildByokPromptFromStatus, parseByokGateResponse, type ByokGatePrompt } from '@/lib/byokGate';
import { FormattedAgentOutput } from '@/components/FormattedAgentOutput';

export type DiagnosticStatus =
  | 'PASSED'
  | 'FAILED'
  | 'BLOCKED'
  | 'NOT_CONFIGURED'
  | 'NOT_RUN'
  | 'RUNNING';

export interface AgentCheckDetail {
  checkName: string;
  status: DiagnosticStatus;
  message: string;
  durationMs: number;
}

export interface AgentDiagnosticReport {
  agentId: string;
  roleName: string;
  mappedRole: string;
  description: string;
  configurationStatus: 'CONFIGURED' | 'PARTIAL' | 'NOT_CONFIGURED';
  modelStatus: {
    provider: string;
    status: DiagnosticStatus;
    details: string;
  };
  toolReadiness: {
    requiredTools: string[];
    availableTools: string[];
    missingTools: string[];
    allReady: boolean;
  };
  lastTestTimestamp?: string;
  currentTestResult: DiagnosticStatus;
  runIdentifier?: string;
  guildsRunId?: string | null;
  durationMs: number;
  failedStep?: string;
  sanitizedError?: string;
  checks: AgentCheckDetail[];
  outputSample?: any;
}

export interface DiagnosticHistoryItem {
  id: string;
  timestamp: string;
  mode: 'config' | 'live';
  agentId: string;
  roleName: string;
  status: DiagnosticStatus;
  durationMs: number;
  guildsRunId?: string | null;
  modelUsed?: string | null;
  failedStep?: string;
  sanitizedError?: string;
}

export interface GuildsReadinessSnapshot {
  reachable: boolean;
  remoteEnabled: boolean;
  baseUrl: string;
  orgId: string;
  defaultModel: string | null;
  connectedModelProviders: string[];
  availableModels: string[];
  guildFound: boolean;
  guildId: string | null;
  guildName: string | null;
  gtmConnectorStatus: string;
  missingAgents: string[];
  error?: string;
}

interface AgentHealthCenterProps {
  userCompany?: any;
  onGoToCompanyPortfolio?: () => void;
  onGoToIcp?: () => void;
  onApproveIcp?: (id: string) => Promise<void>;
  onRejectIcp?: (id: string, reason?: string) => Promise<void>;
  onWorkflowCompleted?: () => void;
  onRequireByok?: (gate?: ByokGatePrompt) => void;
  byokStatus?: any;
  refreshToken?: number;
}

export const AgentHealthCenterView: React.FC<AgentHealthCenterProps> = ({
  userCompany,
  onGoToCompanyPortfolio,
  onGoToIcp,
  onApproveIcp,
  onRejectIcp,
  onWorkflowCompleted,
  onRequireByok,
  byokStatus,
  refreshToken = 0,
}) => {
  const [mode, setMode] = useState<'config' | 'live'>('config');
  const [agents, setAgents] = useState<AgentDiagnosticReport[]>([]);
  const [guildsReadiness, setGuildsReadiness] = useState<GuildsReadinessSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isProvisioning, setIsProvisioning] = useState(false);
  const [runningAgentId, setRunningAgentId] = useState<string | null>(null);
  const [history, setHistory] = useState<DiagnosticHistoryItem[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<AgentDiagnosticReport | null>(null);
  const [e2eResult, setE2eResult] = useState<any | null>(null);
  const [isE2eRunning, setIsE2eRunning] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Bounded Company -> Reviewer -> Scout ICP workflow state
  const [wfName, setWfName] = useState(userCompany?.name || '');
  const [wfDomain, setWfDomain] = useState(userCompany?.domain || '');
  const [wfDesc, setWfDesc] = useState(userCompany?.description || '');
  const [isWorkflowRunning, setIsWorkflowRunning] = useState(false);
  const [workflowResult, setWorkflowResult] = useState<any | null>(null);
  const [workflowError, setWorkflowError] = useState<string | null>(null);
  const [draftActionNotice, setDraftActionNotice] = useState<string | null>(null);

  useEffect(() => {
    if (userCompany) {
      setWfName((prev: string) => prev || userCompany.name || '');
      setWfDomain((prev: string) => prev || userCompany.domain || '');
      setWfDesc((prev: string) => prev || userCompany.description || '');
    }
  }, [userCompany]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/proxy/agents/diagnostics/history');
      if (res.ok) {
        const data = await res.json();
        setHistory(Array.isArray(data) ? data : []);
      }
    } catch {
      // ignore
    }
  }, []);

  const loadDiagnostics = useCallback(
    async (selectedMode: 'config' | 'live' = 'config') => {
      setIsLoading(true);
      setFetchError(null);
      try {
        const res = await fetch(`/api/proxy/agents/diagnostics?mode=${selectedMode}`);
        if (!res.ok) {
          throw new Error(`Backend diagnostic endpoint returned HTTP ${res.status}`);
        }
        const data = await res.json();
        setAgents(data.agents || []);
        if (data.guildsReadiness) {
          setGuildsReadiness(data.guildsReadiness);
        }
        if (data.endToEndTest) {
          setE2eResult(data.endToEndTest);
        }
        await loadHistory();
      } catch (err: any) {
        setFetchError(err.message || 'Failed to fetch diagnostic state from backend.');
      } finally {
        setIsLoading(false);
      }
    },
    [loadHistory]
  );

  const modeRef = React.useRef<'config' | 'live'>(mode);
  modeRef.current = mode;

  useEffect(() => {
    void loadDiagnostics('config');
  }, [loadDiagnostics]);

  useEffect(() => {
    if (refreshToken > 0) {
      setFetchError(null);
      void loadDiagnostics(modeRef.current);
    }
  }, [refreshToken, loadDiagnostics]);

  const handleProvisionGuild = async () => {
    setIsProvisioning(true);
    setFetchError(null);
    try {
      const res = await fetch('/api/proxy/agents/provision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const gate = await parseByokGateResponse(res.clone());
      if (gate) {
        setFetchError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || `Provisioning failed (HTTP ${res.status})`);
      }
      if (data.readiness) {
        setGuildsReadiness(data.readiness);
      }
      await loadDiagnostics(mode);
    } catch (err: any) {
      setFetchError(err.message || 'Failed to provision Guilds team.');
    } finally {
      setIsProvisioning(false);
    }
  };

  const handleRunAll = async () => {
    if (mode === 'live') {
      const preGate = buildByokPromptFromStatus(byokStatus);
      if (preGate) {
        setFetchError(preGate.missingDetails.join(' '));
        onRequireByok?.(preGate);
        return;
      }
    }

    setIsLoading(true);
    setFetchError(null);
    try {
      const res = await fetch('/api/proxy/agents/diagnostics/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const gate = await parseByokGateResponse(res);
      if (gate) {
        setFetchError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }
      if (!res.ok) throw new Error('Run all diagnostics failed');
      const data = await res.json();
      setAgents(data.agents || []);
      if (data.guildsReadiness) setGuildsReadiness(data.guildsReadiness);
      if (data.endToEndTest) setE2eResult(data.endToEndTest);
      await loadHistory();
    } catch (err: any) {
      setFetchError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRunSingle = async (agentId: string) => {
    if (mode === 'live') {
      const preGate = buildByokPromptFromStatus(byokStatus);
      if (preGate) {
        setFetchError(preGate.missingDetails.join(' '));
        onRequireByok?.(preGate);
        return;
      }
    }

    setRunningAgentId(agentId);
    setFetchError(null);
    try {
      const res = await fetch('/api/proxy/agents/diagnostics/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId, mode }),
      });
      const gate = await parseByokGateResponse(res);
      if (gate) {
        setFetchError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }
      if (!res.ok) throw new Error(`Diagnostic failed for ${agentId}`);
      const updatedReport: AgentDiagnosticReport = await res.json();
      setAgents((prev) =>
        prev.map((a) => (a.agentId === updatedReport.agentId ? updatedReport : a))
      );
      if (selectedAgent?.agentId === updatedReport.agentId) {
        setSelectedAgent(updatedReport);
      }
      await loadHistory();
    } catch (err: any) {
      setFetchError(err.message);
    } finally {
      setRunningAgentId(null);
    }
  };

  const handleRunE2e = async () => {
    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setFetchError(preGate.missingDetails.join(' '));
      onRequireByok?.(preGate);
      return;
    }

    setIsE2eRunning(true);
    setFetchError(null);
    try {
      const res = await fetch('/api/proxy/agents/diagnostics/e2e', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const gate = await parseByokGateResponse(res);
      if (gate) {
        setFetchError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setE2eResult(data);
      } else {
        throw new Error(`E2E endpoint returned HTTP ${res.status}`);
      }
    } catch (err: any) {
      setFetchError(err.message || 'E2E pipeline check failed.');
    } finally {
      setIsE2eRunning(false);
    }
  };

  const handleRunIcpWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim() || !wfDomain.trim()) {
      setWorkflowError('Company name and domain are required.');
      return;
    }
    const preGate = buildByokPromptFromStatus(byokStatus);
    if (preGate) {
      setWorkflowError(preGate.missingDetails.join(' '));
      onRequireByok?.(preGate);
      return;
    }

    setIsWorkflowRunning(true);
    setWorkflowError(null);
    setDraftActionNotice(null);
    try {
      const idempotencyKey = `icp_wf_${wfDomain.trim().toLowerCase()}_${Date.now().toString(36)}`;
      const res = await fetch('/api/proxy/workflows/icp-from-company', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: wfName.trim(),
          domain: wfDomain.trim(),
          productDescription: wfDesc.trim() || undefined,
          idempotencyKey,
        }),
      });
      const gate = await parseByokGateResponse(res);
      if (gate) {
        setWorkflowError(gate.missingDetails.join(' '));
        onRequireByok?.(gate);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Workflow request failed (HTTP ${res.status})`);
      }
      setWorkflowResult(data);
      if (onWorkflowCompleted) {
        onWorkflowCompleted();
      }
    } catch (err: any) {
      setWorkflowError(err.message || 'Could not execute Company -> ICP workflow.');
    } finally {
      setIsWorkflowRunning(false);
    }
  };

  const handleDraftDecision = async (action: 'approve' | 'reject') => {
    const draftId = workflowResult?.draftIcp?.id;
    if (!draftId) return;
    setDraftActionNotice(null);
    try {
      if (action === 'approve' && onApproveIcp) {
        await onApproveIcp(draftId);
        setWorkflowResult((prev: any) => ({
          ...prev,
          draftIcp: { ...prev.draftIcp, status: 'APPROVED', is_active: true },
        }));
        setDraftActionNotice('ICP draft approved and activated for prospect campaigns.');
      } else if (action === 'reject' && onRejectIcp) {
        await onRejectIcp(draftId, 'Rejected from Agent Health Center preview');
        setWorkflowResult((prev: any) => ({
          ...prev,
          draftIcp: { ...prev.draftIcp, status: 'REJECTED', is_active: false },
        }));
        setDraftActionNotice('ICP draft rejected.');
      }
    } catch (err: any) {
      setWorkflowError(err.message || `Failed to ${action} ICP draft.`);
    }
  };

  const getStatusBadge = (status: DiagnosticStatus | string) => {
    switch (status) {
      case 'PASSED':
      case 'COMPLETED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            {status}
          </span>
        );
      case 'BLOCKED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
            BLOCKED
          </span>
        );
      case 'FAILED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">
            <XCircle className="h-3.5 w-3.5 text-rose-600" />
            FAILED
          </span>
        );
      case 'RUNNING':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-sky-50 text-sky-700 border border-sky-200 animate-pulse">
            <RefreshCw className="h-3.5 w-3.5 text-sky-600 animate-spin" />
            RUNNING
          </span>
        );
      case 'NOT_RUN':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200">
            NOT RUN
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200">
            {status}
          </span>
        );
    }
  };

  const getAgentIcon = (id: string) => {
    switch (id) {
      case 'agent_scout':
        return <Sparkles className="h-5 w-5 text-blue-600" />;
      case 'agent_researcher':
        return <Cpu className="h-5 w-5 text-indigo-600" />;
      case 'agent_contact':
        return <ShieldCheck className="h-5 w-5 text-emerald-600" />;
      case 'agent_reviewer':
        return <CheckCircle2 className="h-5 w-5 text-amber-600" />;
      default:
        return <Bot className="h-5 w-5 text-slate-600" />;
    }
  };

  const totalPassed = agents.filter((a) => a.currentTestResult === 'PASSED').length;
  const totalBlocked = agents.filter((a) => a.currentTestResult === 'BLOCKED').length;
  const totalFailed = agents.filter((a) => a.currentTestResult === 'FAILED').length;

  return (
    <div className="space-y-6 animate-fadeIn pb-12">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-xl relative overflow-hidden border border-slate-800">
        <div className="absolute top-0 right-0 w-96 h-96 bg-blue-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-medium bg-blue-500/20 text-blue-300 border border-blue-400/30">
              <Activity className="h-3.5 w-3.5 animate-pulse text-sky-400" />
              <span>Multi-Agent System Health & Diagnostics</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Agent Health Center
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 max-w-2xl leading-relaxed">
              Live Guilds runtime inspection, truthful credential checks, individual agent verification, and the bounded Company Intelligence → Evidence Reviewer → Scout ICP workflow.
            </p>
          </div>

          {/* Action Controls & Mode Switcher */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <div className="bg-slate-800/90 p-1 rounded-2xl border border-slate-700/80 flex items-center">
              <button
                onClick={() => {
                  setMode('config');
                  void loadDiagnostics('config');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  mode === 'config'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Config Health
              </button>
              <button
                onClick={() => {
                  setMode('live');
                  void loadDiagnostics('live');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  mode === 'live'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Live Task Verification
              </button>
            </div>

            <button
              onClick={handleRunAll}
              disabled={isLoading}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-2xl bg-white text-slate-900 font-bold text-xs hover:bg-slate-100 shadow-md transition-all active:scale-95 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Run All Diagnostics</span>
            </button>
          </div>
        </div>

        {/* Diagnostic Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 pt-6 border-t border-slate-800/80 text-xs">
          <div className="bg-slate-800/50 p-3 rounded-2xl border border-slate-700/50">
            <span className="text-slate-400 block mb-0.5">Total Agents</span>
            <span className="text-lg font-bold text-white">4 Specialized Roles</span>
          </div>
          <div className="bg-emerald-950/30 p-3 rounded-2xl border border-emerald-500/20">
            <span className="text-emerald-400 block mb-0.5">Passed Checks</span>
            <span className="text-lg font-bold text-emerald-300">{totalPassed} / 4 Agents</span>
          </div>
          <div className="bg-amber-950/30 p-3 rounded-2xl border border-amber-500/20">
            <span className="text-amber-400 block mb-0.5">Blocked (Missing Setup)</span>
            <span className="text-lg font-bold text-amber-300">{totalBlocked} Agents</span>
          </div>
          <div className="bg-rose-950/30 p-3 rounded-2xl border border-rose-500/20">
            <span className="text-rose-400 block mb-0.5">Failed Checks</span>
            <span className="text-lg font-bold text-rose-300">{totalFailed} Agents</span>
          </div>
        </div>
      </div>

      {/* Guilds Runtime Readiness & Provisioning Bar */}
      {guildsReadiness && (
        <div
          className={`p-4 sm:p-5 rounded-3xl border text-xs flex flex-col md:flex-row md:items-center justify-between gap-4 ${
            guildsReadiness.reachable &&
            guildsReadiness.guildFound &&
            guildsReadiness.missingAgents.length === 0
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              : 'bg-amber-50/80 border-amber-200 text-amber-900'
          }`}
        >
          <div className="space-y-1">
            <div className="font-bold flex items-center gap-2">
              <Bot className="h-4 w-4" />
              <span>
                Guilds Runtime ({guildsReadiness.baseUrl}):{' '}
                {!guildsReadiness.reachable
                  ? 'Unreachable'
                  : guildsReadiness.guildFound && guildsReadiness.missingAgents.length === 0
                    ? `Guild "${guildsReadiness.guildName}" Active (4/4 Agents)`
                    : guildsReadiness.guildFound
                      ? `Missing agents: ${guildsReadiness.missingAgents.join(', ')}`
                      : 'Guild "gtm-research-guild" Not Provisioned Yet'}
              </span>
            </div>
            <div className="text-[11px] opacity-85 flex flex-wrap gap-x-4 gap-y-1">
              <span>
                Connected LLM Providers:{' '}
                <strong>
                  {guildsReadiness.connectedModelProviders.length > 0
                    ? guildsReadiness.connectedModelProviders.join(', ')
                    : 'None'}
                </strong>
              </span>
              <span>
                Default Model: <strong>{guildsReadiness.defaultModel || 'None'}</strong>
              </span>
              <span>
                Built-in GTM Connector: <strong>{guildsReadiness.gtmConnectorStatus}</strong>
              </span>
            </div>
          </div>

          {guildsReadiness.reachable && (
            <button
              type="button"
              onClick={handleProvisionGuild}
              disabled={isProvisioning}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-2xl font-bold text-xs shrink-0 transition-all disabled:opacity-50 ${
                !guildsReadiness.guildFound ||
                guildsReadiness.missingAgents.length > 0 ||
                guildsReadiness.connectedModelProviders.length === 0
                  ? 'bg-slate-900 hover:bg-slate-800 text-white'
                  : 'bg-white hover:bg-slate-100 text-slate-800 border border-slate-200'
              }`}
            >
              <Wrench className={`h-3.5 w-3.5 ${isProvisioning ? 'animate-spin' : ''}`} />
              <span>
                {isProvisioning
                  ? 'Provisioning...'
                  : !guildsReadiness.guildFound ||
                      guildsReadiness.missingAgents.length > 0 ||
                      guildsReadiness.connectedModelProviders.length === 0
                    ? 'Provision Guilds 4-Agent Team'
                    : 'Re-Sync Guilds Agents'}
              </span>
            </button>
          )}
        </div>
      )}

      {fetchError && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
            <span>{fetchError}</span>
          </div>
          <button
            onClick={() => void loadDiagnostics(mode)}
            className="underline font-semibold hover:text-rose-950"
          >
            Retry
          </button>
        </div>
      )}

      {/* Four Agents Diagnostic Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {agents.map((agent) => {
          const isRunningThis = runningAgentId === agent.agentId;
          return (
            <div
              key={agent.agentId}
              className="bg-white rounded-3xl border border-slate-200/90 shadow-card hover:shadow-card-hover transition-all p-6 flex flex-col justify-between space-y-4"
            >
              <div>
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-2xl bg-slate-100 flex items-center justify-center shrink-0">
                      {getAgentIcon(agent.agentId)}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-extrabold text-sm sm:text-base text-slate-900">
                          {agent.mappedRole}
                        </h3>
                        <span className="text-[10px] font-mono bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full border border-slate-200">
                          {agent.roleName}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">
                        {agent.description}
                      </p>
                    </div>
                  </div>
                  <div>{getStatusBadge(isRunningThis ? 'RUNNING' : agent.currentTestResult)}</div>
                </div>

                <div className="grid grid-cols-2 gap-2 mt-4 text-[11px]">
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200/80">
                    <span className="text-slate-400 block mb-0.5">Model / Provider</span>
                    <span className="font-semibold text-slate-800 line-clamp-1">
                      {agent.modelStatus.provider}
                    </span>
                    <span className="text-[10px] text-slate-500 block mt-0.5">
                      {agent.modelStatus.details}
                    </span>
                  </div>

                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200/80">
                    <span className="text-slate-400 block mb-0.5">MCP Tools Readiness</span>
                    <span className="font-semibold text-slate-800">
                      {agent.toolReadiness.availableTools.length} /{' '}
                      {agent.toolReadiness.requiredTools.length} Ready
                    </span>
                    <span className="text-[10px] text-slate-500 block mt-0.5">
                      {agent.toolReadiness.allReady ? 'All tools active' : 'Missing tools'}
                    </span>
                  </div>
                </div>

                <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3">
                  {agent.checks.map((chk, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between text-xs py-1 px-2 rounded-lg bg-slate-50/60"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {chk.status === 'PASSED' && (
                          <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        )}
                        {chk.status === 'BLOCKED' && (
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        )}
                        {chk.status === 'FAILED' && (
                          <XCircle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                        )}
                        <span className="text-slate-700 font-medium truncate" title={chk.message}>
                          {chk.checkName}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0 ml-2">
                        {chk.durationMs}ms
                      </span>
                    </div>
                  ))}
                </div>

                {agent.sanitizedError && (
                  <div className="mt-3 p-3 rounded-2xl bg-amber-50/80 border border-amber-200 text-amber-800 text-[11px] flex items-start gap-2">
                    <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold block">
                        {agent.failedStep ? `Step: ${agent.failedStep}` : 'Blocked / Attention Required'}
                      </span>
                      <span>{agent.sanitizedError}</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs gap-2">
                <div className="text-[11px] text-slate-400 space-x-2 truncate">
                  <span>
                    Duration:{' '}
                    <strong className="text-slate-600 font-mono">{agent.durationMs}ms</strong>
                  </span>
                  {agent.runIdentifier && (
                    <span className="hidden sm:inline font-mono text-[10px] text-slate-400">
                      ID: {agent.runIdentifier}
                    </span>
                  )}
                  {agent.guildsRunId && (
                    <span className="font-mono text-[10px] text-indigo-600">
                      Guilds: {agent.guildsRunId}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {agent.outputSample && (
                    <button
                      onClick={() => setSelectedAgent(agent)}
                      className="px-2.5 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs flex items-center gap-1 transition-colors"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Inspect</span>
                    </button>
                  )}

                  <button
                    onClick={() => void handleRunSingle(agent.agentId)}
                    disabled={isRunningThis}
                    className="px-3 py-1 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold text-xs flex items-center gap-1.5 transition-colors active:scale-95 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isRunningThis ? 'animate-spin' : ''}`} />
                    <span>Test Agent</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bounded Company -> Evidence Reviewer -> Scout ICP Generation Workflow */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 sm:p-8 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2">
              <Workflow className="h-5 w-5 text-sky-600" />
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                Company → Reviewer → Scout ICP Workflow
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
              Executes the bounded onboarding pipeline: Company Intelligence collects public sources → Evidence Reviewer audits facts and blocks unsafe claims → Scout drafts a structured ICP saved in <strong>Pending Approval</strong> status.
            </p>
          </div>
          {onGoToCompanyPortfolio && (
            <button
              type="button"
              onClick={onGoToCompanyPortfolio}
              className="text-xs font-semibold text-sky-700 hover:text-sky-900 flex items-center gap-1 shrink-0"
            >
              <span>Open My Company Portfolio</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <form onSubmit={handleRunIcpWorkflow} className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <input
            type="text"
            placeholder="Company Name (e.g. Octavia Flow)"
            value={wfName}
            onChange={(e) => setWfName(e.target.value)}
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-sky-500 outline-none text-slate-800"
          />
          <input
            type="text"
            placeholder="Domain (e.g. stripe.com)"
            value={wfDomain}
            onChange={(e) => setWfDomain(e.target.value)}
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-sky-500 outline-none text-slate-800"
          />
          <button
            type="submit"
            disabled={isWorkflowRunning}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs transition-all disabled:opacity-50"
          >
            <Play className={`h-3.5 w-3.5 ${isWorkflowRunning ? 'animate-spin' : ''}`} />
            <span>{isWorkflowRunning ? 'Running 3-Agent Handoff...' : 'Run Company → ICP Workflow'}</span>
          </button>
          <input
            type="text"
            placeholder="Product / service offering description (optional)"
            value={wfDesc}
            onChange={(e) => setWfDesc(e.target.value)}
            className="md:col-span-3 px-3.5 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-sky-500 outline-none text-slate-800"
          />
        </form>

        {workflowError && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
            <span>{workflowError}</span>
          </div>
        )}

        {draftActionNotice && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center justify-between gap-2">
            <span>{draftActionNotice}</span>
            {onGoToIcp && (
              <button
                type="button"
                onClick={onGoToIcp}
                className="underline font-bold hover:text-emerald-950"
              >
                View in ICP Strategy →
              </button>
            )}
          </div>
        )}

        {workflowResult?.workflow && (
          <div className="space-y-4 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-500 font-medium">Workflow Run:</span>
                <span className="font-mono text-slate-700">{workflowResult.workflow.id}</span>
                {getStatusBadge(workflowResult.workflow.status)}
              </div>
              {workflowResult.workflow.error_message && (
                <span className="text-rose-700 font-medium">{workflowResult.workflow.error_message}</span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(workflowResult.workflow.stages || []).map((st: any, idx: number) => (
                <div
                  key={st.stage}
                  className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800">
                      {idx + 1}. {st.agentName}
                    </span>
                    {getStatusBadge(st.status)}
                  </div>
                  <div className="text-[11px] text-slate-500 space-y-0.5">
                    {st.guildsRunId && (
                      <div className="font-mono text-indigo-600">Guilds Run: {st.guildsRunId}</div>
                    )}
                    {st.durationMs !== undefined && <div>Duration: {st.durationMs}ms</div>}
                  </div>
                  {st.outputSummary && <p className="text-[11px] text-slate-700">{st.outputSummary}</p>}
                  {st.error && <p className="text-[11px] text-rose-700 font-medium">{st.error}</p>}
                </div>
              ))}
            </div>

            {workflowResult.draftIcp && (
              <div className="p-5 rounded-2xl border border-sky-200 bg-sky-50/50 space-y-4 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-sm text-slate-900">
                        {workflowResult.draftIcp.name}
                      </h3>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                        {workflowResult.draftIcp.status || 'PENDING_APPROVAL'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Version {workflowResult.draftIcp.version} ·{' '}
                      {workflowResult.draftIcp.service_offering}
                    </p>
                  </div>

                  {workflowResult.draftIcp.status === 'PENDING_APPROVAL' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleDraftDecision('approve')}
                        className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                      >
                        Approve ICP
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDraftDecision('reject')}
                        className="px-3.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-semibold"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[11px]">
                  <div className="bg-white p-3 rounded-xl border border-slate-200">
                    <span className="font-bold text-slate-700 block mb-1">Target Industries</span>
                    <div className="text-slate-600">
                      {(workflowResult.draftIcp.target_industries || []).join(', ')}
                    </div>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-slate-200">
                    <span className="font-bold text-slate-700 block mb-1">Buyer Roles</span>
                    <div className="text-slate-600">
                      {(workflowResult.draftIcp.target_roles || []).join(', ')}
                    </div>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-slate-200">
                    <span className="font-bold text-slate-700 block mb-1">Buying Triggers</span>
                    <div className="text-slate-600">
                      {(workflowResult.draftIcp.buying_triggers || []).slice(0, 3).join('; ')}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Non-Persistent E2E Sanity Check Section */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-indigo-600" />
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                End-to-End Agent Handoff Dry-Run Check
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
              Runs a dry-run Company Intelligence → Evidence Reviewer → Scout handoff without altering your active workspace ICP.
            </p>
          </div>

          <button
            onClick={handleRunE2e}
            disabled={isE2eRunning}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-2xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white font-bold text-xs hover:from-indigo-700 hover:to-blue-700 shadow-md shadow-blue-500/10 transition-all active:scale-95 disabled:opacity-50 shrink-0"
          >
            <Play className={`h-4 w-4 ${isE2eRunning ? 'animate-spin' : ''}`} />
            <span>Verify Full 3-Stage Handoff</span>
          </button>
        </div>

        {e2eResult && (
          <div className="mt-5 space-y-3">
            <div className="flex items-center justify-between bg-slate-50 p-3 rounded-2xl border border-slate-200/80 text-xs flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <span className="text-slate-500">Pipeline Execution:</span>
                {getStatusBadge(e2eResult.status)}
                <span className="font-mono text-slate-400 text-[11px] ml-2">
                  ({e2eResult.durationMs}ms)
                </span>
              </div>
              {e2eResult.status === 'PASSED' && e2eResult.dataContractValid ? (
                <div className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                  <Check className="h-3.5 w-3.5" />
                  <span>Data Contract Validated End-to-End</span>
                </div>
              ) : (
                <div className="text-[11px] font-semibold text-amber-700">
                  {e2eResult.error || `Dry-run ended with status ${e2eResult.status}`}
                </div>
              )}
            </div>

            {e2eResult.status !== 'PASSED' &&
              /429|free-models-per-day|rate limit|credits|quota/i.test(e2eResult.error || '') && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>Upstream OpenRouter Free-Tier Daily Limit Reached (HTTP 429)</span>
                  </p>
                  <p className="text-[11px] text-amber-800 leading-relaxed">
                    OpenRouter caps <code className="font-mono">:free</code> tier accounts at 50 daily requests across all free models. To unblock live LLM runs, switch providers (e.g. OpenAI or Gemini) or update your model in BYOK Settings, add OpenRouter credits, or wait for the 00:00 UTC quota reset.
                  </p>
                </div>
              )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              {(e2eResult.stepsExecuted || []).map((step: string, idx: number) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/60 flex items-start gap-2"
                >
                  <span className="h-5 w-5 rounded-full bg-blue-100 text-blue-700 text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    {idx + 1}
                  </span>
                  <span className="text-slate-700 font-medium text-[11px]">{step}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Diagnostic History Log */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-card p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-bold text-slate-900">Diagnostic Run History (Persisted)</h2>
          </div>
          <span className="text-xs text-slate-400">{history.length} runs recorded</span>
        </div>

        {history.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No diagnostic runs recorded yet. Click &quot;Run All Diagnostics&quot; above to execute checks.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400 text-[11px]">
                  <th className="pb-2 font-medium">Timestamp</th>
                  <th className="pb-2 font-medium">Agent</th>
                  <th className="pb-2 font-medium">Mode</th>
                  <th className="pb-2 font-medium">Status</th>
                  <th className="pb-2 font-medium">Duration</th>
                  <th className="pb-2 font-medium">Guilds Run / Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.slice(0, 12).map((h) => (
                  <tr key={h.id} className="hover:bg-slate-50/50">
                    <td className="py-2.5 text-slate-500 font-mono text-[11px]">
                      {new Date(h.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2.5 font-semibold text-slate-800">{h.roleName}</td>
                    <td className="py-2.5 uppercase font-mono text-[10px] text-slate-500">
                      {h.mode}
                    </td>
                    <td className="py-2.5">{getStatusBadge(h.status)}</td>
                    <td className="py-2.5 font-mono text-slate-600">{h.durationMs}ms</td>
                    <td className="py-2.5 text-slate-600 text-[11px] max-w-xs truncate">
                      {h.sanitizedError || h.guildsRunId || 'Check completed'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Output Sample Modal */}
      {selectedAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 max-h-[85vh] flex flex-col space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                {getAgentIcon(selectedAgent.agentId)}
                <h3 className="font-bold text-sm text-slate-900">
                  {selectedAgent.mappedRole} — Validated Output Sample
                </h3>
              </div>
              <button
                onClick={() => setSelectedAgent(null)}
                className="h-8 w-8 rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 flex items-center justify-center font-bold text-sm"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-slate-50 border border-slate-200 p-4 rounded-2xl">
              <FormattedAgentOutput
                agentName={selectedAgent.roleName}
                value={selectedAgent.outputSample}
                maxHeightClass="max-h-[55vh]"
              />
            </div>

            <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
              <span>Status: {selectedAgent.currentTestResult}</span>
              <button
                onClick={() => setSelectedAgent(null)}
                className="px-4 py-1.5 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
