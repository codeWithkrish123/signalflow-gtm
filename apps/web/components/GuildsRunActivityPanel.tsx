'use client';

import React, { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
  AlertTriangle,
  XCircle,
  Database,
} from 'lucide-react';
import { FormattedAgentOutput } from '@/components/FormattedAgentOutput';

export interface GuildsAgentRunRecord {
  agentName: string;
  agentId?: string;
  runId?: string;
  status: string;
  modelUsed?: string;
  response?: string;
  structured?: Record<string, any> | null;
  error?: string;
}

export interface GuildsWorkspaceRunItem {
  runId: string;
  agentId: string;
  agentName: string;
  guildId: string;
  guildName: string;
  status: 'active' | 'completed' | 'failed';
  taskType?: string;
  modelUsed?: string;
  requestId?: string;
  targetLabel?: string;
  promptPreview?: string;
  response?: string;
  responseStructured?: Record<string, any> | null;
  error?: string;
  source?: 'guilds_live' | 'postgres_history';
  createdAt?: string;
  updatedAt?: string;
}

export interface LatestGuildsActivityPayload {
  workspaceId?: string;
  guildsBaseUrl?: string | null;
  directByokActive?: boolean;
  persistedHistoryCount?: number;
  latestCampaign?: {
    id: string;
    name: string;
    raw_prompt: string;
    status: string;
    target_count?: number;
    discovered_count?: number;
    current_target?: string | null;
    error_message?: string | null;
    guilds_activity?: {
      plannerRun?: {
        agentName: string;
        agentId?: string;
        runId?: string;
        status: string;
        modelUsed?: string;
        response?: string;
      };
      targets?: Array<{
        domain: string;
        name: string;
        status: string;
        error?: string;
        guildsRun?: {
          guildName?: string;
          status: string;
          response?: string;
          error?: string;
          agents: GuildsAgentRunRecord[];
        };
      }>;
      updatedAt?: string;
    };
    created_at?: string;
    updated_at?: string;
  } | null;
  latestTargets?: Array<{
    id: string;
    domain: string;
    name: string;
    research_source?: string;
    researched_at?: string;
    provider_diagnostics?: {
      guilds?: {
        guildName?: string;
        status?: string;
        agentsCompleted?: number;
        agentsTotal?: number;
        agents?: GuildsAgentRunRecord[];
      };
    };
  }>;
  latestEnrichmentJob?: {
    id: string;
    domain: string;
    status: string;
    currentStep: string;
    guildsRun?: {
      guildName?: string;
      status: string;
      response?: string;
      error?: string;
      agents?: GuildsAgentRunRecord[];
    };
    error?: string;
    updatedAt?: string;
  } | null;
  guildsWorkspace?: {
    guildId: string | null;
    guildName: string | null;
    runs: GuildsWorkspaceRunItem[];
  };
}

function formatShortTime(iso?: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function statusPillClass(status?: string): string {
  const s = (status || '').toLowerCase();
  if (['completed', 'passed'].includes(s)) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (['running', 'active', 'approved'].includes(s)) {
    return 'bg-sky-50 text-sky-700 border-sky-200';
  }
  if (['failed', 'unavailable', 'blocked'].includes(s)) {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (s === 'partial') {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

function StatusIcon({ status }: { status?: string }) {
  const s = (status || '').toLowerCase();
  if (['completed', 'passed'].includes(s)) {
    return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />;
  }
  if (['running', 'active', 'approved'].includes(s)) {
    return <Loader2 className="h-3.5 w-3.5 text-sky-600 animate-spin shrink-0" />;
  }
  if (['failed', 'unavailable', 'blocked'].includes(s)) {
    return <XCircle className="h-3.5 w-3.5 text-rose-600 shrink-0" />;
  }
  if (s === 'partial') {
    return <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />;
  }
  return <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />;
}

export const GuildsAgentsList: React.FC<{
  agents: GuildsAgentRunRecord[];
  guildName?: string;
  overallStatus?: string;
  defaultExpandAll?: boolean;
}> = ({ agents, guildName, overallStatus, defaultExpandAll = false }) => {
  const [expandedAgent, setExpandedAgent] = useState<string | null>(null);

  if (!agents || agents.length === 0) return null;

  return (
    <div className="space-y-2">
      {(guildName || overallStatus) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="font-mono">{guildName || 'gtm-research-guild'}</span>
          {overallStatus && (
            <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${statusPillClass(overallStatus)}`}>
              {overallStatus}
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {agents.map((agent) => {
          const isExpanded = defaultExpandAll || expandedAgent === agent.agentName;
          const hasDetail = Boolean(agent.response || agent.error || agent.runId);
          return (
            <div
              key={agent.agentName}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2"
            >
              <button
                type="button"
                onClick={() =>
                  hasDetail && setExpandedAgent((prev) => (prev === agent.agentName ? null : agent.agentName))
                }
                className="w-full flex items-center justify-between gap-2 text-left"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <StatusIcon status={agent.status} />
                  <span className="text-xs font-bold text-slate-900 truncate">{agent.agentName}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${statusPillClass(
                      agent.status
                    )}`}
                  >
                    {agent.status}
                  </span>
                  {hasDetail && !defaultExpandAll && (
                    isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                    )
                  )}
                </div>
              </button>

              {agent.runId && (
                <p className="text-[10px] font-mono text-slate-400 truncate">Run: {agent.runId}</p>
              )}

              {isExpanded && (agent.response || agent.error) && (
                <div className="pt-2 border-t border-slate-200/80">
                  {agent.error ? (
                    <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2 break-words">
                      {agent.error}
                    </p>
                  ) : (
                    <div className="bg-slate-50/70 border border-slate-200/80 rounded-lg p-2.5">
                      <FormattedAgentOutput
                        agentName={agent.agentName}
                        value={agent.response}
                        structured={agent.structured}
                        maxHeightClass="max-h-60"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface GuildsRunActivityPanelProps {
  data: LatestGuildsActivityPayload | null;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  title?: string;
}

export const GuildsRunActivityPanel: React.FC<GuildsRunActivityPanelProps> = ({
  data,
  onRefresh,
  isRefreshing = false,
  title = 'Latest Guilds Run & Agent Chats',
}) => {
  const [viewMode, setViewMode] = useState<'pipeline' | 'chats'>('pipeline');
  const [expandedChatRunId, setExpandedChatRunId] = useState<string | null>(null);
  const [isCollapsed, setIsCollapsed] = useState(false);

  if (!data) return null;

  const { latestCampaign, latestTargets = [], latestEnrichmentJob, guildsWorkspace, guildsBaseUrl } = data;
  const workspaceRuns = guildsWorkspace?.runs || [];
  const campaignTargets = latestCampaign?.guilds_activity?.targets || [];
  const plannerRun = latestCampaign?.guilds_activity?.plannerRun;

  // Build target-level 4-agent cards from campaign activity first, or fall back to latest targets / enrichment job
  const targetCards: Array<{
    domain: string;
    name: string;
    status: string;
    error?: string;
    agents: GuildsAgentRunRecord[];
    guildName?: string;
  }> = [];

  if (campaignTargets.length > 0) {
    for (const item of campaignTargets) {
      targetCards.push({
        domain: item.domain,
        name: item.name || item.domain,
        status: item.guildsRun?.status || item.status,
        error: item.error || item.guildsRun?.error,
        agents: item.guildsRun?.agents || [],
        guildName: item.guildsRun?.guildName,
      });
    }
  } else if (latestTargets.length > 0) {
    for (const t of latestTargets) {
      const agents = t.provider_diagnostics?.guilds?.agents || [];
      if (agents.length > 0) {
        targetCards.push({
          domain: t.domain,
          name: t.name || t.domain,
          status: t.provider_diagnostics?.guilds?.status || 'completed',
          agents,
          guildName: t.provider_diagnostics?.guilds?.guildName,
        });
      }
    }
  } else if (latestEnrichmentJob?.guildsRun?.agents?.length) {
    targetCards.push({
      domain: latestEnrichmentJob.domain,
      name: latestEnrichmentJob.domain,
      status: latestEnrichmentJob.guildsRun.status,
      error: latestEnrichmentJob.guildsRun.error || latestEnrichmentJob.error,
      agents: latestEnrichmentJob.guildsRun.agents,
      guildName: latestEnrichmentJob.guildsRun.guildName,
    });
  }

  const hasAnyContent = Boolean(
    latestCampaign || targetCards.length > 0 || workspaceRuns.length > 0 || latestEnrichmentJob
  );
  if (!hasAnyContent) return null;

  const isRunningCampaign = Boolean(
    latestCampaign && ['APPROVED', 'RUNNING'].includes(latestCampaign.status)
  );
  const isDirectByok = Boolean(data.directByokActive || !guildsBaseUrl);
  const studioUrl = !isDirectByok && guildsBaseUrl ? guildsBaseUrl : null;

  return (
    <div className="bg-white rounded-2xl border border-indigo-200/90 shadow-sm overflow-hidden animate-fadeIn">
      {/* Top Header */}
      <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-indigo-50/90 via-sky-50/60 to-white border-b border-indigo-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            {isRunningCampaign ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900">{title}</h3>
              {guildsWorkspace?.guildName && (
                <span className="px-2 py-0.5 rounded-full bg-white border border-indigo-200 text-indigo-700 font-mono text-[10px] font-semibold">
                  {guildsWorkspace.guildName}
                </span>
              )}
              {typeof data.persistedHistoryCount === 'number' && data.persistedHistoryCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold"
                  title="Runs durably saved in PostgreSQL agent_run_history"
                >
                  <Database className="h-2.5 w-2.5" />
                  PG Saved ({data.persistedHistoryCount})
                </span>
              )}
              {latestCampaign && (
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${statusPillClass(
                    latestCampaign.status
                  )}`}
                >
                  Campaign: {latestCampaign.status}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-600 mt-0.5">
              {latestCampaign
                ? latestCampaign.current_target
                  ? `${latestCampaign.name} — ${latestCampaign.current_target}`
                  : `${latestCampaign.name} (${latestCampaign.discovered_count || 0}/${
                      latestCampaign.target_count || 4
                    } targets persisted)`
                : workspaceRuns.length > 0
                  ? isDirectByok
                    ? `Showing ${workspaceRuns.length} recent agent run(s) recorded in Direct BYOK PostgreSQL history.`
                    : `Showing ${workspaceRuns.length} recent agent run(s) synced directly from Guilds Workspace.`
                  : isDirectByok
                    ? 'Synced 4-agent Direct BYOK execution telemetry.'
                    : 'Synced 4-agent Guilds execution telemetry.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex p-0.5 rounded-xl bg-white border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setViewMode('pipeline');
                setIsCollapsed(false);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                viewMode === 'pipeline'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              4-Agent Target Runs ({targetCards.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('chats');
                setIsCollapsed(false);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all flex items-center gap-1 ${
                viewMode === 'chats'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MessageSquare className="h-3 w-3" />
              <span>{isDirectByok ? 'Saved Agent Logs' : 'Guilds Workspace Chats'} ({workspaceRuns.length})</span>
            </button>
          </div>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="p-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 transition-colors"
              title={isDirectByok ? 'Refresh saved agent runs' : 'Refresh Guilds agent runs'}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
          )}

          {studioUrl ? (
            <a
              href={studioUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-700"
            >
              <span>Guilds Studio</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-[11px] font-semibold text-sky-800">
              Direct BYOK Mode
            </span>
          )}

          <button
            type="button"
            onClick={() => setIsCollapsed((c) => !c)}
            className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-600"
          >
            {isCollapsed ? 'Expand' : 'Collapse'}
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <div className="p-4 sm:p-5 space-y-4">
          {/* Prompt & Error Summary */}
          {latestCampaign && (
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Latest Search Prompt
                </span>
                {plannerRun?.runId && (
                  <span className="text-[10px] font-mono text-indigo-600">
                    gtm-scout planner run: {plannerRun.runId}
                  </span>
                )}
              </div>
              <p className="text-slate-800 font-medium">{latestCampaign.raw_prompt}</p>
              {latestCampaign.error_message && (
                <p className="text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 text-[11px]">
                  {latestCampaign.error_message}
                </p>
              )}
            </div>
          )}

          {viewMode === 'pipeline' ? (
            <div className="space-y-4">
              {targetCards.length > 0 ? (
                targetCards.map((target) => (
                  <div
                    key={target.domain}
                    className="rounded-2xl border border-slate-200 p-4 space-y-3 bg-white"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <StatusIcon status={target.status} />
                        <span className="text-xs font-bold text-slate-900">{target.name}</span>
                        <span className="text-[11px] font-mono text-slate-500">{target.domain}</span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${statusPillClass(
                          target.status
                        )}`}
                      >
                        {target.status}
                      </span>
                    </div>

                    {target.error && (
                      <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2">
                        {target.error}
                      </p>
                    )}

                    {target.agents.length > 0 ? (
                      <GuildsAgentsList agents={target.agents} />
                    ) : (
                      <p className="text-[11px] text-slate-400">
                        Waiting for Guilds agents to start for {target.domain}...
                      </p>
                    )}
                  </div>
                ))
              ) : workspaceRuns.length > 0 ? (
                <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-3.5 text-xs text-sky-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <Sparkles className="h-4 w-4 text-sky-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">
                        No target company campaign is active yet, but {workspaceRuns.length} Guilds agent chat(s) ran recently.
                      </p>
                      <p className="text-[11px] text-sky-800 mt-0.5">
                        If you just clicked &ldquo;Analyze &amp; Structure Query&rdquo;, click &ldquo;Approve &amp; Launch Discovery Campaign&rdquo; on Lead Discovery to search companies with all 4 agents, or switch to &ldquo;Guilds Workspace Chats&rdquo; to inspect the latest chats.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewMode('chats')}
                    className="shrink-0 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold"
                  >
                    View Guilds Chats ({workspaceRuns.length})
                  </button>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  No 4-agent target runs recorded for the latest search yet.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
              {workspaceRuns.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  No recent chats found on Guilds Workspace ({studioUrl}).
                </p>
              ) : (
                workspaceRuns.map((run) => {
                  const isOpen = expandedChatRunId === run.runId;
                  return (
                    <div
                      key={run.runId}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedChatRunId((prev) => (prev === run.runId ? null : run.runId))}
                        className="w-full flex flex-wrap items-center justify-between gap-2 text-left"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <StatusIcon status={run.status} />
                          <span className="text-xs font-bold text-slate-900">{run.agentName}</span>
                          {run.targetLabel && (
                            <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-mono text-slate-700 truncate max-w-[220px]">
                              {run.targetLabel}
                            </span>
                          )}
                          {run.taskType && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[9px] font-bold uppercase text-indigo-700">
                              {run.taskType.replace(/_/g, ' ')}
                            </span>
                          )}
                          {run.source === 'postgres_history' && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[9px] font-semibold text-emerald-700">
                              PG History
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[10px] text-slate-400">
                            {formatShortTime(run.updatedAt || run.createdAt)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${statusPillClass(
                              run.status
                            )}`}
                          >
                            {run.status}
                          </span>
                          {isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                          )}
                        </div>
                      </button>

                      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                        <span>Run: {run.runId}</span>
                        {run.requestId && <span>Req: {run.requestId}</span>}
                      </div>

                      {isOpen && (
                        <div className="pt-2 border-t border-slate-200 space-y-2 text-[11px]">
                          {run.promptPreview && (
                            <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                              <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                                Prompt Sent to {run.agentName}
                              </span>
                              <p className="text-slate-700 whitespace-pre-wrap break-words">{run.promptPreview}</p>
                            </div>
                          )}
                          {run.error ? (
                            <div className="bg-rose-50 border border-rose-200 rounded-lg p-2.5 text-rose-700">
                              <span className="text-[10px] font-bold uppercase block mb-1">Error</span>
                              <p className="break-words">{run.error}</p>
                            </div>
                          ) : run.response || run.responseStructured ? (
                            <div className="bg-white border border-indigo-200/80 rounded-lg p-2.5">
                              <FormattedAgentOutput
                                agentName={run.agentName}
                                value={run.response}
                                structured={run.responseStructured}
                                maxHeightClass="max-h-64"
                              />
                            </div>
                          ) : (
                            <p className="text-slate-400 italic">Waiting for assistant reply...</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
