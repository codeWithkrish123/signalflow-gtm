import { ICPProfile, LlmProvider } from '@signalflow/shared';
import { enrichmentOrchestrator, JobState } from './enrichmentOrchestrator.js';
import { credentialVault } from './credentialVault.js';
import { byokLlmRunner, resolveWorkspaceLlmConfig, verifyByokLlmKey } from './byokLlmRunner.js';
import {
  agentRunHistoryRepository,
  AgentTaskType,
} from '../db/repositories/agentRunHistoryRepository.js';
import { extractJsonObject } from '../utils/jsonExtract.js';

export type LlmRuntimeMode = 'auto' | 'guilds' | 'direct_byok';

export interface GuildsExecutionOptions {
  workspaceId?: string;
  guildId?: string;
  maxWaitTimeoutMs?: number;
}

export interface IGTMResearchOrchestrator {
  startResearch(domain: string, icp: Partial<ICPProfile>, options?: GuildsExecutionOptions): Promise<JobState>;
  getResearchStatus(jobId: string): Promise<JobState | undefined>;
  isGuildsRemoteEnabled(): boolean;
}

type GuildRecord = { id: string; name: string };
type AgentRecord = {
  id: string;
  name: string;
  focus?: string;
  config?: { model?: string;[key: string]: unknown };
};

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
  gtmConnectorStatus: 'connected' | 'pending' | 'disconnected' | 'missing' | 'unknown';
  agents: Array<{
    roleName: string;
    configured: boolean;
    agentId: string | null;
    model: string | null;
    focus: string | null;
  }>;
  missingAgents: string[];
  error?: string;
}

export interface GuildsAgentExecutionResult {
  status: 'PASSED' | 'FAILED' | 'BLOCKED';
  agentId?: string;
  guildsRunId?: string;
  modelUsed?: string;
  text?: string;
  durationMs: number;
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

const DEFAULT_AGENT_SPECS: Record<
  (typeof RESEARCH_TEAM)[number],
  { focus: string }
> = {
  'gtm-scout': {
    focus: 'Scout & ICP Strategist: convert company portfolios into structured ICPs and account targeting criteria.',
  },
  'firmographic-analyst': {
    focus: 'Company Intelligence Researcher: collect verifiable firmographics, tech stacks, and dated source URLs.',
  },
  'buying-signal-tracker': {
    focus: 'Decision-Maker Finder: identify buyer personas, verified contacts, and buying intent signals.',
  },
  'dossier-architect': {
    focus: 'Evidence Reviewer: verify claims against sources, filter SSRF/injections, and remove duplicates.',
  },
};
type AgentRunStatus = 'pending' | 'active' | 'completed' | 'failed' | 'unavailable';
export type GuildsAgentState = {
  agentName: string;
  agentId?: string;
  runId?: string;
  status: AgentRunStatus;
  response?: string;
  error?: string;
};
export type GuildsRunState = {
  guildName?: string;
  status: 'pending' | 'active' | 'completed' | 'partial' | 'failed' | 'unavailable';
  response?: string;
  error?: string;
  agents?: GuildsAgentState[];
};
type GuildsRunContext = {
  updatedAt: string;
  guildId?: string;
  guildsRun?: GuildsRunState;
};
type RemoteRunRecord = {
  id?: string;
  runId?: string;
  status?: string;
  generating?: boolean;
  errors?: { message?: string; error_type?: string } | Array<{ message?: string; error_type?: string }> | null;
  created_at?: string;
  updated_at?: string;
};
type RemoteMessageRecord = {
  seq?: number;
  payload?: {
    role?: string;
    content?: unknown;
  };
};
type GuildsFileRecord = { content?: string };

const RESEARCH_TEAM = [
  'gtm-scout',
  'firmographic-analyst',
  'buying-signal-tracker',
  'dossier-architect',
] as const;

export class GuildsAdapter implements IGTMResearchOrchestrator {
  private get baseUrl(): string {
    return (process.env.GUILDS_BASE_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  }

  private get timeoutMs(): number {
    return Number.parseInt(process.env.GUILDS_REQUEST_TIMEOUT_MS || '30000', 10);
  }

  private get remoteRunTimeoutMs(): number {
    return Number.parseInt(process.env.GUILDS_RUN_TIMEOUT_MS || '600000', 10);
  }

  private get remoteRunMonitorTimeoutMs(): number {
    return Number.parseInt(process.env.GUILDS_RUN_MONITOR_TIMEOUT_MS || '1800000', 10);
  }

  public isGuildsRemoteEnabled(): boolean {
    return (process.env.GUILDS_INTEGRATION_ENABLED || '').toLowerCase() === 'true';
  }

  public getLlmRuntimeMode(): LlmRuntimeMode {
    const raw = (process.env.LLM_RUNTIME_MODE || 'auto').trim().toLowerCase();
    if (raw === 'direct_byok' || raw === 'guilds') return raw;
    return 'auto';
  }

  public isMultiUserAuthRequired(): boolean {
    const raw = (process.env.AUTH_MODE || '').trim().toLowerCase();
    if (raw === 'required') return true;
    if (raw === 'optional-local') return false;
    return process.env.NODE_ENV === 'production';
  }

  public shouldUseDirectByok(workspaceId: string = 'default'): boolean {
    const mode = this.getLlmRuntimeMode();
    if (mode === 'direct_byok') return true;
    if (mode === 'guilds') return false;

    const creds = credentialVault.getCredentials(workspaceId);
    const hasPersonalKey = Boolean(resolveWorkspaceLlmConfig(creds));

    // In strict multi-user SaaS mode, keep each user's key isolated in direct BYOK calls
    // rather than writing across a shared Guilds org_home instance.
    if (this.isMultiUserAuthRequired() && credentialVault.isStrictIsolation()) {
      return hasPersonalKey || credentialVault.hasExplicitLlmOverride(workspaceId);
    }

    // In single-operator / local mode, sync BYOK directly with Guilds (Port 8080) when remote Guilds is enabled.
    if (!this.isGuildsRemoteEnabled() && hasPersonalKey) {
      return true;
    }
    return false;
  }

  public canExecuteLlm(workspaceId: string = 'default'): boolean {
    const mode = this.getLlmRuntimeMode();
    const creds = credentialVault.getCredentials(workspaceId);
    const hasPersonalKey = Boolean(resolveWorkspaceLlmConfig(creds));

    if (mode === 'direct_byok') return hasPersonalKey;
    if (mode === 'guilds') return this.isGuildsRemoteEnabled();
    if (this.isMultiUserAuthRequired() && credentialVault.isStrictIsolation()) return hasPersonalKey;
    return this.isGuildsRemoteEnabled() || hasPersonalKey;
  }

  private get orgId(): string {
    return process.env.GUILDS_ORG_ID || 'org_home';
  }

  private guildsHeaders(json = false): HeadersInit {
    return {
      'X-Guilds-User': process.env.GUILDS_USER_ID || 'user_operator',
      'X-Guilds-Org': this.orgId,
      ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(process.env.GUILDS_MCP_AUTH_TOKEN
        ? { Authorization: `Bearer ${process.env.GUILDS_MCP_AUTH_TOKEN}` }
        : {}),
    };
  }

  private async requestJson<T>(url: string, init: RequestInit = {}, deadline?: number): Promise<T> {
    if (deadline !== undefined && Date.now() >= deadline) {
      throw new Error('Guilds job deadline expired before the request could start');
    }
    const response = await fetch(url, {
      ...init,
      headers: { ...this.guildsHeaders(Boolean(init.body)), ...init.headers },
      signal: init.signal || AbortSignal.timeout(
        deadline === undefined
          ? this.timeoutMs
          : Math.max(1, Math.min(this.timeoutMs, deadline - Date.now()))
      ),
    });
    if (!response.ok) {
      let detail = '';
      try {
        const txt = await response.text();
        if (txt) detail = `: ${txt.slice(0, 220)}`;
      } catch {
        // ignore body read error
      }
      throw new Error(`Guilds API ${init.method || 'GET'} ${new URL(url).pathname} returned HTTP ${response.status}${detail}`);
    }
    return response.json() as Promise<T>;
  }

  private async findMatchingGuildAndAgents(
    guilds: GuildRecord[],
    guildId?: string
  ): Promise<{ guild: GuildRecord; agents: AgentRecord[]; agentMap: Map<string, AgentRecord> } | null> {
    const targetGuildId = guildId || process.env.GUILDS_GUILD_ID;
    if (targetGuildId) {
      const explicitGuild = guilds.find((c) => c.id === targetGuildId);
      if (!explicitGuild) return null;
      const guildAgents = await this.requestJson<AgentRecord[]>(
        `${this.baseUrl}/api/guilds/${encodeURIComponent(explicitGuild.id)}/agents`
      );
      return {
        guild: explicitGuild,
        agents: guildAgents,
        agentMap: new Map(guildAgents.map((a) => [a.name, a])),
      };
    }

    const nameMatched =
      guilds.find((candidate) => candidate.name === 'gtm-research-guild') ||
      guilds.find((candidate) => candidate.name.startsWith('gtm-research-guild')) ||
      guilds.find((candidate) => /^signalflow.*research.*guild/i.test(candidate.name));

    if (nameMatched) {
      const guildAgents = await this.requestJson<AgentRecord[]>(
        `${this.baseUrl}/api/guilds/${encodeURIComponent(nameMatched.id)}/agents`
      );
      return {
        guild: nameMatched,
        agents: guildAgents,
        agentMap: new Map(guildAgents.map((a) => [a.name, a])),
      };
    }

    // Safely inspect guilds only matching a complete 4-agent RESEARCH_TEAM (never blind first-guild fallback)
    for (const candidate of guilds) {
      try {
        const guildAgents = await this.requestJson<AgentRecord[]>(
          `${this.baseUrl}/api/guilds/${encodeURIComponent(candidate.id)}/agents`
        );
        const agentMap = new Map(guildAgents.map((a) => [a.name, a]));
        if (RESEARCH_TEAM.every((role) => agentMap.has(role))) {
          return { guild: candidate, agents: guildAgents, agentMap };
        }
      } catch {
        // Skip unreadable candidate guild
      }
    }

    return null;
  }

  private async resolveResearchTeam(guildId?: string): Promise<{ guild: GuildRecord; agents: Map<string, AgentRecord> }> {
    const guilds = await this.requestJson<GuildRecord[]>(`${this.baseUrl}/api/guilds`);
    const resolved = await this.findMatchingGuildAndAgents(guilds, guildId);
    if (!resolved) {
      const targetGuildId = guildId || process.env.GUILDS_GUILD_ID;
      throw new Error(
        targetGuildId
          ? `Configured Guild "${targetGuildId}" was not found`
          : 'Required Guild "gtm-research-guild" was not found'
      );
    }

    const missingAgents = RESEARCH_TEAM.filter((name) => !resolved.agentMap.has(name));
    if (missingAgents.length) {
      throw new Error(`Required Guilds agents are missing: ${missingAgents.join(', ')}`);
    }
    return { guild: resolved.guild, agents: resolved.agentMap };
  }

  private async runAgent(
    job: GuildsRunContext,
    agent: GuildsAgentState,
    domain: string,
    message: string,
    deadline: number,
    onUpdate?: (state: GuildsRunState) => Promise<void>
  ): Promise<string | undefined> {
    if (!agent.agentId) {
      agent.status = 'unavailable';
      agent.error = 'Agent was not resolved from the configured Guild.';
      return undefined;
    }

    const timeoutMs = Math.max(0, deadline - Date.now());
    let runId: string | undefined;
    try {
      try {
        const createdRun = await this.requestJson<RemoteRunRecord>(
          `${this.baseUrl}/api/agents/${encodeURIComponent(agent.agentId)}/runs`,
          { method: 'POST', body: JSON.stringify({ message }) },
          deadline
        );
        runId = createdRun.id || createdRun.runId;
      } catch (error) {
        const messageText = error instanceof Error ? error.message : '';
        if (!messageText.includes('HTTP 409')) throw error;
        runId = await this.findExistingCompanyRun(agent.agentId, domain);
        if (!runId) throw error;
      }
      if (!runId) throw new Error('Guilds accepted the run but returned no run ID');

      agent.runId = runId;
      agent.status = 'active';
      job.updatedAt = new Date().toISOString();
      await this.notifyRunUpdate(job, onUpdate);
      const runUrl = `${this.baseUrl}/api/runs/${encodeURIComponent(runId)}`;

      while (Date.now() < deadline) {
        const run = await this.requestJson<RemoteRunRecord>(runUrl, {}, deadline);
        const runError = this.errorFromRun(run);
        if (runError) {
          throw new Error(`Guilds generation error${runError.errorType ? ` (${runError.errorType})` : ''}: ${runError.message}`);
        }
        if (['failed', 'cancelled', 'canceled'].includes(run.status || '')) {
          throw new Error(`Guilds run ended with status "${run.status}"`);
        }
        if (run.status === 'completed' || run.generating === false) {
          agent.response = await this.getAssistantResponse(runUrl, domain, job.guildId);
          agent.status = agent.response ? 'completed' : 'failed';
          if (!agent.response) agent.error = 'Guilds run finished without an assistant response.';
          job.updatedAt = new Date().toISOString();
          await this.notifyRunUpdate(job, onUpdate);
          return agent.response;
        }
        if (run.status && !['active', 'pending', 'queued', 'running'].includes(run.status)) {
          throw new Error(`Guilds run ended with status "${run.status}"`);
        }
        await new Promise((resolve) => setTimeout(resolve, Math.min(1000, deadline - Date.now())));
      }
      agent.status = 'active';
      agent.error = `Local polling window expired after ${timeoutMs}ms; continuing to monitor the remote Guilds run.`;
      job.updatedAt = new Date().toISOString();
      await this.notifyRunUpdate(job, onUpdate);
      void this.monitorRemoteRun(job, agent, runId, domain, job.guildsRun?.guildName || 'Guilds', onUpdate);
      return undefined;
    } catch (error) {
      agent.status = 'failed';
      agent.error = error instanceof Error ? error.message : 'Unknown Guilds agent error';
      job.updatedAt = new Date().toISOString();
      console.warn(`[GuildsAdapter] Agent "${agent.agentName}" failed: ${agent.error}`);
      await this.notifyRunUpdate(job, onUpdate);
      return undefined;
    }
  }

  private async monitorRemoteRun(
    job: GuildsRunContext,
    agent: GuildsAgentState,
    runId: string,
    domain: string,
    guildName: string,
    onUpdate?: (state: GuildsRunState) => Promise<void>
  ): Promise<void> {
    const timeoutMs = Math.max(1000, this.remoteRunMonitorTimeoutMs);
    const deadline = Date.now() + timeoutMs;
    const runUrl = `${this.baseUrl}/api/runs/${encodeURIComponent(runId)}`;
    let terminal = false;

    while (Date.now() < deadline && !terminal) {
      try {
        const run = await this.requestJson<RemoteRunRecord>(runUrl);
        const runError = this.errorFromRun(run);
        if (runError) {
          agent.status = 'failed';
          agent.error = `Guilds generation error${runError.errorType ? ` (${runError.errorType})` : ''}: ${runError.message}`;
          terminal = true;
        } else if (['failed', 'cancelled', 'canceled'].includes(run.status || '')) {
          agent.status = 'failed';
          agent.error = `Guilds run ended with status "${run.status}"`;
          terminal = true;
        } else if (run.status === 'completed' || run.generating === false) {
          agent.response = await this.getAssistantResponse(runUrl, domain, job.guildId);
          agent.status = agent.response ? 'completed' : 'failed';
          agent.error = agent.response ? undefined : 'Guilds run finished without an assistant response.';
          terminal = true;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown Guilds polling error';
        console.warn(`[GuildsAdapter] Could not reconcile timed-out run "${runId}": ${message}`);
      }

      if (!terminal && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(5000, deadline - Date.now())));
      }
    }

    if (!terminal) {
      agent.status = 'failed';
      agent.error = `Guilds run could not be reconciled within ${timeoutMs}ms after the local polling window expired.`;
    }
    this.updateGuildsSummary(job, guildName);
    await this.notifyRunUpdate(job, onUpdate);
  }

  private async notifyRunUpdate(
    job: GuildsRunContext,
    onUpdate?: (state: GuildsRunState) => Promise<void>
  ): Promise<void> {
    if (!onUpdate || !job.guildsRun) return;
    try {
      await onUpdate({
        ...job.guildsRun,
        agents: (job.guildsRun.agents || []).map((agent) => ({ ...agent })),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Guilds state persistence error';
      console.error(`[GuildsAdapter] Could not persist Guilds run state: ${message}`);
    }
  }

  private updateGuildsSummary(job: GuildsRunContext, guildName: string): void {
    const agents = job.guildsRun?.agents || [];
    const completed = agents.filter((agent) => agent.status === 'completed').length;
    const active = agents.some((agent) => ['pending', 'active'].includes(agent.status));
    const status = active
      ? 'active'
      : completed === agents.length
        ? 'completed'
        : completed > 0
          ? 'partial'
          : 'failed';
    const response = agents
      .filter((agent) => agent.response)
      .map((agent) => `${agent.agentName}:\n${agent.response}`)
      .join('\n\n');
    const failures = agents
      .filter((agent) => agent.error)
      .map((agent) => `${agent.agentName}: ${agent.error}`)
      .join('\n');
    job.guildsRun = {
      guildName,
      status,
      agents,
      response: response || undefined,
      error: failures || undefined,
    };
    job.updatedAt = new Date().toISOString();
  }

  private async dispatchRemoteRun(
    job: GuildsRunContext,
    domain: string,
    targetRoles: string[],
    guildId?: string,
    maxWaitTimeoutMs?: number,
    onUpdate?: (state: GuildsRunState) => Promise<void>
  ): Promise<void> {
    job.guildsRun = {
      status: 'pending',
      agents: RESEARCH_TEAM.map((agentName) => ({ agentName, status: 'pending' })),
    };
    await this.notifyRunUpdate(job, onUpdate);
    try {
      const { guild, agents } = await this.resolveResearchTeam(guildId || process.env.GUILDS_GUILD_ID);
      job.guildId = guild.id;
      const states = RESEARCH_TEAM.map((agentName) => ({
        agentName,
        agentId: agents.get(agentName)!.id,
        status: 'pending' as const,
      }));
      job.guildsRun = { guildName: guild.name, status: 'active', agents: states };
      await this.notifyRunUpdate(job, onUpdate);
      const runTimeoutMs = Math.max(1, maxWaitTimeoutMs ?? this.remoteRunTimeoutMs);
      const deadline = () => Date.now() + runTimeoutMs;
      const liveResearchPrefix = `This is a NEW live research run for ${domain}, requested at ${new Date().toISOString()}. Do not use saved Guild notes, prior runs, memory, or cached company dossiers as current evidence. Invoke the authorized GTM tools for fresh provider data during this run. Cite source URLs and publication dates; if a live lookup fails or returns no data, say so rather than guessing.`;

      const scout = states[0]!;
      const scoutResponse = await this.runAgent(
        job,
        scout,
        domain,
        `${liveResearchPrefix}\n\nUse gtm_search_companies and gtm_get_company_profile for a fresh company lookup, then prepare a concise research plan. Target roles: ${targetRoles.join(', ')}. Identify facts that need sourced verification. Do not invent missing company information. Include source URLs for claims. Return final findings only; do not narrate your process or tool usage.`,
        deadline(),
        onUpdate
      );
      this.updateGuildsSummary(job, guild.name);

      const specialistContext = [
        `Target company domain: ${domain}`,
        `Target roles: ${targetRoles.join(', ')}`,
        scoutResponse ? `Scout research plan:\n${scoutResponse.slice(0, 8000)}` : 'Scout did not return a response; independently inspect the target.',
      ].join('\n\n');
      const specialistResponses = await Promise.all([
        this.runAgent(
          job,
          states[1]!,
          domain,
          `${liveResearchPrefix}\n\n${specialistContext}\n\nInvoke gtm_get_company_profile, gtm_get_technology_observations, and gtm_get_company_evidence for fresh company firmographics and technology stack. Return concise final findings supported by sources, with URLs and publication/observation dates, and note unavailable fields. Do not narrate your process, tool usage, or delegation.`,
          deadline(),
          onUpdate
        ),
        this.runAgent(
          job,
          states[2]!,
          domain,
          `${liveResearchPrefix}\n\n${specialistContext}\n\nInvoke gtm_get_company_buying_signals, gtm_search_company_news, and gtm_search_decision_makers for fresh decision-maker and buying-signal research. Return concise final findings with sources and dates; clearly distinguish provider-verified facts from inferences. Do not claim an email is verified unless a verification tool confirms it. Do not narrate your process, tool usage, or delegation.`,
          deadline(),
          onUpdate
        ),
      ]);
      this.updateGuildsSummary(job, guild.name);

      const sourceContext = specialistResponses
        .map((response, index) => `${index === 0 ? 'Firmographic analyst' : 'Buying-signal tracker'}:\n${(response || 'No response returned.').slice(0, 8000)}`)
        .join('\n\n');
      await this.runAgent(
        job,
        states[3]!,
        domain,
        `${liveResearchPrefix}\n\nSynthesize a concise, sourced company research dossier for ${domain}. Target roles: ${targetRoles.join(', ')}. Invoke gtm_research_company and gtm_get_company_evidence to validate the fresh research before synthesis. Use the Scout and specialist findings below, but do not use saved notes or prior-run data as evidence. Do not add unsupported facts. Mark unknown information as unknown, preserve source URLs and dates, separate verified facts from hypotheses, and report contradictions. Return final findings only; do not narrate your process, tools, or delegation.\n\nScout:\n${(scoutResponse || 'No response returned.').slice(0, 8000)}\n\n${sourceContext}`,
        deadline(),
        onUpdate
      );
      this.updateGuildsSummary(job, guild.name);
      await this.notifyRunUpdate(job, onUpdate);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Guilds integration error';
      const existing = job.guildsRun?.agents || [];
      for (const agent of existing) {
        if (agent.status === 'pending') {
          agent.status = 'unavailable';
          agent.error = message;
        }
      }
      job.guildsRun = {
        guildName: job.guildsRun?.guildName,
        status: 'unavailable',
        agents: existing,
        error: message,
      };
      job.updatedAt = new Date().toISOString();
      console.warn(`[GuildsAdapter] Could not dispatch Guilds research: ${message}`);
      await this.notifyRunUpdate(job, onUpdate);
    }
  }

  public async startCompanyResearch(
    domain: string,
    targetRoles: string[],
    onUpdate: (state: GuildsRunState) => Promise<void>,
    options: Pick<GuildsExecutionOptions, 'guildId' | 'maxWaitTimeoutMs'> = {}
  ): Promise<GuildsRunState> {
    if (!this.isGuildsRemoteEnabled()) {
      const unavailable: GuildsRunState = {
        status: 'unavailable',
        error: 'Remote Guilds integration is disabled.',
        agents: RESEARCH_TEAM.map((agentName) => ({
          agentName,
          status: 'unavailable',
          error: 'Remote Guilds integration is disabled.',
        })),
      };
      await this.notifyRunUpdate({ updatedAt: new Date().toISOString(), guildsRun: unavailable }, onUpdate);
      return unavailable;
    }

    const cleanDomain = domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const context: GuildsRunContext = {
      updatedAt: new Date().toISOString(),
      guildsRun: {
        status: 'pending',
        agents: RESEARCH_TEAM.map((agentName) => ({ agentName, status: 'pending' })),
      },
    };
    await this.notifyRunUpdate(context, onUpdate);
    void this.dispatchRemoteRun(
      context,
      cleanDomain,
      targetRoles,
      options.guildId,
      options.maxWaitTimeoutMs,
      onUpdate
    );
    return {
      ...context.guildsRun!,
      agents: (context.guildsRun!.agents || []).map((agent) => ({ ...agent })),
    };
  }

  private extractText(content: unknown): string {
    if (typeof content === 'string') return content.trim();
    if (content && typeof content === 'object' && 'text' in content && typeof content.text === 'string') {
      return content.text.trim();
    }
    if (!Array.isArray(content)) return '';
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
          return part.text;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();
  }

  private errorFromRun(run: RemoteRunRecord): { message: string; errorType?: string } | undefined {
    const errors = Array.isArray(run.errors) ? run.errors : run.errors ? [run.errors] : [];
    const error = errors.find((item) => item.message);
    return error?.message
      ? { message: error.message, errorType: error.error_type }
      : undefined;
  }

  private hasMatchingCompanyPrompt(messages: RemoteMessageRecord[], domain: string): boolean {
    const normalizedDomain = domain.toLowerCase();
    return messages.some((item) =>
      item.payload?.role === 'user' &&
      this.extractText(item.payload.content).toLowerCase().includes(normalizedDomain)
    );
  }

  private async findExistingCompanyRun(agentId: string, domain: string): Promise<string | undefined> {
    const runs = await this.requestJson<RemoteRunRecord[]>(
      `${this.baseUrl}/api/agents/${encodeURIComponent(agentId)}/runs`
    );
    const createdCutoff = Date.now() - 24 * 60 * 60 * 1000;
    const updatedCutoff = Date.now() - 30 * 60 * 1000;

    for (const run of runs.slice(0, 20)) {
      const runId = run.id || run.runId;
      const createdAt = run.created_at ? Date.parse(run.created_at) : Number.NaN;
      const updatedAt = run.updated_at || run.created_at;
      const recentlyUpdated = updatedAt ? Date.parse(updatedAt) >= updatedCutoff : false;
      if (!runId || (Number.isFinite(createdAt) && createdAt < createdCutoff) ||
        (!run.generating && !recentlyUpdated) || ['failed', 'cancelled', 'canceled'].includes(run.status || '')) {
        continue;
      }

      const messages = await this.requestJson<RemoteMessageRecord[]>(
        `${this.baseUrl}/api/runs/${encodeURIComponent(runId)}/messages`
      );
      if (this.hasMatchingCompanyPrompt(messages, domain)) return runId;
    }
    return undefined;
  }

  private savedGuildFilePath(response: string, guildId?: string): string | undefined {
    if (!guildId) return undefined;
    const escapedGuildId = guildId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pathMatch = response.match(
      new RegExp(`(?:org\\/[^\\s/]+\\/guilds\\/)?${escapedGuildId}\\/([^\\s\`"'<>]+)`, 'i')
    );
    return pathMatch?.[1]?.replace(/[),.;]+$/, '');
  }

  private async getAssistantResponse(
    runUrl: string,
    domain: string,
    guildId?: string
  ): Promise<string | undefined> {
    const messages = await this.requestJson<RemoteMessageRecord[]>(`${runUrl}/messages`);
    let relevantMessages = messages;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const item = messages[index]!;
      if (item.payload?.role === 'user' &&
        this.extractText(item.payload.content).toLowerCase().includes(domain.toLowerCase())) {
        relevantMessages = messages.slice(index + 1);
        break;
      }
    }

    const response = relevantMessages
      .filter((item) => item.payload?.role === 'assistant')
      .map((item) => this.extractText(item.payload?.content))
      .filter(Boolean)
      .at(-1);
    if (!response) return undefined;

    const filePath = this.savedGuildFilePath(response, guildId);
    if (!filePath) return response;
    try {
      const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
      const report = await this.requestJson<GuildsFileRecord>(
        `${this.baseUrl}/api/guilds/${encodeURIComponent(guildId!)}/files/${encodedPath}`
      );
      return report.content?.trim() || response;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Guilds file lookup error';
      console.warn(`[GuildsAdapter] Could not load Guilds report file "${filePath}": ${message}`);
      return response;
    }
  }

  /**
   * Starts a research task.
   * If remote Guilds execution is configured and enabled, delegates to Guilds agent runner.
   * Starts the remote Guilds Scout run alongside the provider-backed GTM research job.
   */
  public async startResearch(
    domain: string,
    icp: Partial<ICPProfile>,
    options: GuildsExecutionOptions = {}
  ): Promise<JobState> {
    const workspaceId = options.workspaceId || 'default';
    const cleanDomain = domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');

    // Construct unified ICP
    const resolvedIcp: ICPProfile = {
      name: icp.name || 'GTM Target ICP',
      serviceOffering: icp.serviceOffering || 'AI Customer Support and Automation Platform',
      targetIndustries: icp.targetIndustries || ['Software', 'Internet', 'Financial Services'],
      targetEmployeeRange: icp.targetEmployeeRange || ['10-50', '50-200', '200-500'],
      targetRoles: icp.targetRoles || ['CTO', 'CEO', 'Founder', 'VP Engineering', 'Head of Data'],
      requiredTechnologies: icp.requiredTechnologies || [],
      negativeTechnologies: icp.negativeTechnologies || [],
      weightFit: icp.weightFit ?? 0.4,
      weightIntent: icp.weightIntent ?? 0.6,
    };

    // 2. Create GTM tracker job and immediately return 202 to client
    const job = enrichmentOrchestrator.createJob(cleanDomain, resolvedIcp, workspaceId);

    job.guildsRun = this.isGuildsRemoteEnabled()
      ? { status: 'pending' }
      : { status: 'unavailable', error: 'Remote Guilds integration is disabled.' };

    // Dispatch remote Guilds agents independently of the provider-backed dossier.
    if (this.isGuildsRemoteEnabled()) {
      void this.dispatchRemoteRun(
        job,
        cleanDomain,
        resolvedIcp.targetRoles,
        options.guildId,
        options.maxWaitTimeoutMs
      );
    }

    (async () => {
      await enrichmentOrchestrator.runEnrichmentJob(job.id);
    })().catch((err) => {
      console.error('[GuildsAdapter] Enrichment execution error:', err);
    });

    return job;
  }

  public async inspectGuildsReadiness(guildId?: string): Promise<GuildsReadinessSnapshot> {
    const base: GuildsReadinessSnapshot = {
      reachable: false,
      remoteEnabled: this.isGuildsRemoteEnabled(),
      baseUrl: this.baseUrl,
      orgId: this.orgId,
      defaultModel: null,
      connectedModelProviders: [],
      availableModels: [],
      guildFound: false,
      guildId: null,
      guildName: null,
      gtmConnectorStatus: 'unknown',
      agents: RESEARCH_TEAM.map((roleName) => ({
        roleName,
        configured: false,
        agentId: null,
        model: null,
        focus: null,
      })),
      missingAgents: [...RESEARCH_TEAM],
    };

    if (!base.remoteEnabled) {
      return base;
    }

    try {
      const guilds = await this.requestJson<GuildRecord[]>(`${this.baseUrl}/api/guilds`);
      base.reachable = true;

      try {
        const modelsData = await this.requestJson<{
          default?: string | null;
          providers?: Array<{ id: string; connected?: boolean }>;
          models?: Array<{ id: string }>;
        }>(`${this.baseUrl}/api/orgs/${encodeURIComponent(this.orgId)}/models`);
        base.defaultModel = modelsData.default || null;
        base.connectedModelProviders = (modelsData.providers || [])
          .filter((p) => p.connected)
          .map((p) => p.id);
        base.availableModels = (modelsData.models || []).map((m) => m.id);
      } catch (err: any) {
        base.error = `Could not read Guilds model providers: ${err?.message || 'unknown error'}`;
      }

      try {
        const connData = await this.requestJson<{
          connections?: Array<{ mcp_server_id?: string; slug?: string; status?: string }>;
        }>(`${this.baseUrl}/api/mcp/connections`);
        const gtmConn = (connData.connections || []).find(
          (c) => c.mcp_server_id === 'mcp_gtm' || c.slug === 'gtm'
        );
        if (!gtmConn) {
          base.gtmConnectorStatus = 'missing';
        } else if (gtmConn.status === 'connected') {
          base.gtmConnectorStatus = 'connected';
        } else if (gtmConn.status === 'pending') {
          base.gtmConnectorStatus = 'pending';
        } else {
          base.gtmConnectorStatus = 'disconnected';
        }
      } catch {
        base.gtmConnectorStatus = 'unknown';
      }

      const resolved = await this.findMatchingGuildAndAgents(guilds, guildId);
      if (!resolved) {
        return base;
      }

      base.guildFound = true;
      base.guildId = resolved.guild.id;
      base.guildName = resolved.guild.name;

      const agentByName = resolved.agentMap;

      base.agents = RESEARCH_TEAM.map((roleName) => {
        const rec = agentByName.get(roleName);
        return {
          roleName,
          configured: Boolean(rec),
          agentId: rec?.id || null,
          model: rec?.config?.model || null,
          focus: rec?.focus || null,
        };
      });
      base.missingAgents = RESEARCH_TEAM.filter((roleName) => !agentByName.has(roleName));
      return base;
    } catch (err: any) {
      base.error = err?.message || 'Guilds orchestrator unreachable';
      return base;
    }
  }

  public async ensureResearchGuildProvisioned(
    options: { model?: string; updateExistingModels?: boolean } = {}
  ): Promise<GuildsReadinessSnapshot> {
    const snapshot = await this.inspectGuildsReadiness();
    if (!snapshot.reachable) {
      throw new Error(snapshot.error || `Guilds orchestrator at ${this.baseUrl} is unreachable.`);
    }
    if (snapshot.connectedModelProviders.length === 0) {
      throw new Error('No LLM model provider is connected in Guilds. Connect OpenRouter, OpenAI, or Gemini in BYOK Settings first.');
    }

    const preferredModel =
      options.model ||
      snapshot.defaultModel ||
      (snapshot.availableModels.includes('openrouter/google/gemini-2.5-flash-lite')
        ? 'openrouter/google/gemini-2.5-flash-lite'
        : snapshot.availableModels[0]);

    if (!preferredModel) {
      throw new Error('No runnable model is available in Guilds org models.');
    }

    let guildId = snapshot.guildId;
    if (!guildId) {
      const candidateNames = [
        'gtm-research-guild',
        `gtm-research-guild-${Date.now().toString(36).slice(-4)}`,
      ];
      let lastCreateErr: unknown;
      for (const candidateName of candidateNames) {
        try {
          const created = await this.requestJson<GuildRecord>(`${this.baseUrl}/api/guilds`, {
            method: 'POST',
            body: JSON.stringify({
              name: candidateName,
              about: 'Autonomous B2B Company Intelligence & Lead Research Guild',
              description:
                'Four-agent SignalFlow GTM intelligence guild: Scout / ICP Strategist, Company Intelligence Researcher, Decision-Maker Finder, and Evidence Reviewer.',
              visibility: 'private',
            }),
          });
          guildId = created.id;
          break;
        } catch (err: any) {
          lastCreateErr = err;
          if (!String(err?.message || '').includes('HTTP 409')) {
            throw err;
          }
        }
      }
      if (!guildId) {
        throw lastCreateErr instanceof Error ? lastCreateErr : new Error('Failed to create Guilds research guild');
      }
    }

    const existingAgents = await this.requestJson<AgentRecord[]>(
      `${this.baseUrl}/api/guilds/${encodeURIComponent(guildId)}/agents`
    );
    const existingByName = new Map(existingAgents.map((a) => [a.name, a]));

    for (const roleName of RESEARCH_TEAM) {
      const existing = existingByName.get(roleName);
      if (existing) {
        if (options.updateExistingModels && existing.config?.model !== preferredModel) {
          await this.requestJson(
            `${this.baseUrl}/api/agents/${encodeURIComponent(existing.id)}/config`,
            {
              method: 'PUT',
              body: JSON.stringify({
                config: {
                  model: preferredModel,
                  browser: Boolean(existing.config?.browser),
                },
              }),
            }
          );
        }
        continue;
      }
      await this.requestJson<AgentRecord>(
        `${this.baseUrl}/api/guilds/${encodeURIComponent(guildId)}/agents`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: roleName,
            focus: DEFAULT_AGENT_SPECS[roleName].focus,
            config: {
              model: preferredModel,
              browser: false,
            },
          }),
        }
      );
    }

    return this.inspectGuildsReadiness(guildId);
  }

  public async syncWorkspaceLlmToGuilds(options: {
    llmProvider: LlmProvider;
    llmModel?: string;
    apiKey: string;
  }): Promise<{ provider: string; model: string; readiness: GuildsReadinessSnapshot }> {
    const cleanKey = options.apiKey.trim();
    if (!cleanKey) {
      throw new Error('An LLM API key is required to connect Guilds.');
    }

    const rawModel = (options.llmModel || '').trim();
    let guildProvider: 'openrouter' | 'openai' | 'local';
    let guildModelId: string;
    let baseUrl: string | undefined;

    if (options.llmProvider === 'openai') {
      const upstream = rawModel.replace(/^openai\//i, '') || 'gpt-4o-mini';
      guildProvider = 'openai';
      guildModelId = `openai/${upstream}`;
    } else if (options.llmProvider === 'gemini') {
      const upstream = rawModel.replace(/^(local|gemini|models)\//i, '') || 'gemini-2.0-flash';
      guildProvider = 'local';
      guildModelId = `local/${upstream}`;
      baseUrl = 'https://generativelanguage.googleapis.com/v1beta/openai';
    } else {
      const keyCheck = await verifyByokLlmKey('openrouter', cleanKey);
      if (keyCheck.rejected) {
        throw new Error(keyCheck.reason || 'OpenRouter rejected the key.');
      }
      const upstream = rawModel.replace(/^openrouter\//i, '') || 'openai/gpt-4o-mini';
      guildProvider = 'openrouter';
      guildModelId = `openrouter/${upstream}`;
    }

    const encodedOrg = encodeURIComponent(this.orgId);
    await this.requestJson(
      `${this.baseUrl}/api/orgs/${encodedOrg}/model-providers/${encodeURIComponent(guildProvider)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          api_key: cleanKey,
          ...(baseUrl ? { base_url: baseUrl } : {}),
          models: [guildModelId],
        }),
      }
    );

    await this.requestJson(`${this.baseUrl}/api/orgs/${encodedOrg}/default-model`, {
      method: 'PUT',
      body: JSON.stringify({ model: guildModelId }),
    });

    const readiness = await this.ensureResearchGuildProvisioned({
      model: guildModelId,
      updateExistingModels: true,
    });

    return { provider: guildProvider, model: guildModelId, readiness };
  }

  public async clearGuildsModelProviders(): Promise<void> {
    if (!this.isGuildsRemoteEnabled()) return;
    const encodedOrg = encodeURIComponent(this.orgId);
    await this.requestJson(`${this.baseUrl}/api/orgs/${encodedOrg}/default-model`, {
      method: 'PUT',
      body: JSON.stringify({ model: null }),
    }).catch(() => { });

    for (const provider of ['openrouter', 'openai', 'local']) {
      await fetch(
        `${this.baseUrl}/api/orgs/${encodedOrg}/model-providers/${encodeURIComponent(provider)}`,
        {
          method: 'DELETE',
          headers: this.guildsHeaders(false),
          signal: AbortSignal.timeout(this.timeoutMs),
        }
      ).catch(() => { });
    }
  }

  private isExternalQuotaOrAuthError(message: string): boolean {
    return /\b429\b|rate\s*limit|free-models-per-day|quota\s*exceeded|insufficient_quota|add\s+\d+\s+credits|payment\s*required|\b402\b|\b401\b|\b403\b|unauthorized/i.test(
      message
    );
  }

  private isTransientTransportError(message: string): boolean {
    if (!message || this.isExternalQuotaOrAuthError(message)) return false;
    return /connection\s*error|econnreset|econnrefused|etimedout|socket\s*hang\s*up|network\s*error|fetch\s*failed|aborted\s*due\s*to\s*timeout|timed\s*out|\b502\b|\b503\b|\b504\b/i.test(
      message
    );
  }

  private async executeSingleRemoteRunAttempt(params: {
    agentRole: (typeof RESEARCH_TEAM)[number];
    agentId: string;
    agentModel?: string;
    guildId: string;
    defaultModel?: string | null;
    prompt: string;
    requestId: string;
    timeoutMs: number;
    deadline: number;
    startTime: number;
  }): Promise<GuildsAgentExecutionResult> {
    const taggedPrompt = `[request_id:${params.requestId}]\n${params.prompt}`;
    let runId: string | undefined;

    try {
      try {
        const createdRun = await this.requestJson<RemoteRunRecord>(
          `${this.baseUrl}/api/agents/${encodeURIComponent(params.agentId)}/runs`,
          { method: 'POST', body: JSON.stringify({ message: taggedPrompt }) },
          params.deadline
        );
        runId = createdRun.id || createdRun.runId;
      } catch (err: any) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('HTTP 409')) {
          runId = await this.findRunByMarker(params.agentId, `[request_id:${params.requestId}]`);
          if (!runId) {
            return {
              status: 'BLOCKED',
              agentId: params.agentId,
              modelUsed: params.agentModel || undefined,
              durationMs: Date.now() - params.startTime,
              error: `Guilds agent "${params.agentRole}" is busy with another active run (HTTP 409).`,
            };
          }
        } else {
          throw err;
        }
      }

      if (!runId) {
        return {
          status: 'FAILED',
          agentId: params.agentId,
          modelUsed: params.agentModel || undefined,
          durationMs: Date.now() - params.startTime,
          error: 'Guilds created run without returning run ID.',
        };
      }

      const effectiveModel = params.agentModel || params.defaultModel || undefined;
      const runUrl = `${this.baseUrl}/api/runs/${encodeURIComponent(runId)}`;
      while (Date.now() < params.deadline) {
        const run = await this.requestJson<RemoteRunRecord>(runUrl, {}, params.deadline);
        const runError = this.errorFromRun(run);
        if (runError) {
          const fullMsg = `Guilds generation error${runError.errorType ? ` (${runError.errorType})` : ''}: ${runError.message}`;
          const isBlocked = this.isExternalQuotaOrAuthError(runError.message);
          return {
            status: isBlocked ? 'BLOCKED' : 'FAILED',
            agentId: params.agentId,
            guildsRunId: runId,
            modelUsed: effectiveModel,
            durationMs: Date.now() - params.startTime,
            error: fullMsg,
          };
        }
        if (['failed', 'cancelled', 'canceled'].includes(run.status || '')) {
          return {
            status: 'FAILED',
            agentId: params.agentId,
            guildsRunId: runId,
            modelUsed: effectiveModel,
            durationMs: Date.now() - params.startTime,
            error: `Guilds run ended with status "${run.status}".`,
          };
        }
        if (run.status === 'completed' || run.generating === false) {
          const text = await this.getAssistantResponse(
            runUrl,
            `[request_id:${params.requestId}]`,
            params.guildId
          );
          if (!text) {
            return {
              status: 'FAILED',
              agentId: params.agentId,
              guildsRunId: runId,
              modelUsed: effectiveModel,
              durationMs: Date.now() - params.startTime,
              error: 'Guilds run completed without an assistant response.',
            };
          }
          return {
            status: 'PASSED',
            agentId: params.agentId,
            guildsRunId: runId,
            modelUsed: effectiveModel,
            text,
            durationMs: Date.now() - params.startTime,
          };
        }
        await new Promise((resolve) =>
          setTimeout(resolve, Math.max(25, Math.min(750, params.deadline - Date.now())))
        );
      }

      if (runId) {
        await this.requestJson(
          `${this.baseUrl}/api/runs/${encodeURIComponent(runId)}/cancel`,
          { method: 'POST', body: '{}' }
        ).catch(() => { });
      }

      return {
        status: 'FAILED',
        agentId: params.agentId,
        guildsRunId: runId,
        modelUsed: effectiveModel,
        durationMs: Date.now() - params.startTime,
        error: `Guilds agent "${params.agentRole}" timed out after ${params.timeoutMs}ms (run cancelled cleanly).`,
      };
    } catch (err: any) {
      const errMsg = err?.message || 'Guilds execution failed';
      return {
        status: this.isExternalQuotaOrAuthError(errMsg) ? 'BLOCKED' : 'FAILED',
        agentId: params.agentId,
        guildsRunId: runId,
        modelUsed: params.agentModel || params.defaultModel || undefined,
        durationMs: Date.now() - params.startTime,
        error: errMsg,
      };
    }
  }

  private async recordExecutionToHistory(
    options: {
      agentRole: (typeof RESEARCH_TEAM)[number];
      prompt: string;
      requestId: string;
      workspaceId?: string;
      taskType?: AgentTaskType;
      targetDomain?: string;
      campaignId?: string;
    },
    result: GuildsAgentExecutionResult,
    guildMeta?: { guildId?: string | null; guildName?: string | null }
  ): Promise<void> {
    const ws = options.workspaceId || 'default';
    let parsedStructured: Record<string, any> | null = null;
    if (result.text) {
      try {
        const obj = extractJsonObject(result.text);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          parsedStructured = obj as Record<string, any>;
        }
      } catch {
        // Non-JSON text output
      }
    }
    const promptMeta = this.extractPromptMeta(options.prompt);
    const inferredTaskType: AgentTaskType =
      options.taskType ||
      (options.requestId.startsWith('plan_')
        ? 'PLANNER'
        : options.requestId.startsWith('wf_')
          ? 'ICP_WORKFLOW'
          : options.requestId.startsWith('cmp_')
            ? 'BUYER_COMPARISON'
            : options.requestId.startsWith('diag_')
              ? 'DIAGNOSTIC'
              : options.requestId.startsWith('tgt_')
                ? 'TARGET_RESEARCH'
                : 'AGENT_TASK');

    await agentRunHistoryRepository
      .upsertRun({
        id: `hist_${options.requestId}_${options.agentRole}`,
        workspace_id: ws,
        campaign_id: options.campaignId || null,
        target_domain: options.targetDomain || promptMeta.targetLabel || null,
        task_type: inferredTaskType,
        agent_id: result.agentId || null,
        agent_name: options.agentRole,
        guild_id: guildMeta?.guildId || null,
        guild_name: guildMeta?.guildName || null,
        guilds_run_id: result.guildsRunId || null,
        request_id: options.requestId,
        status:
          result.status === 'PASSED'
            ? 'completed'
            : result.status === 'BLOCKED'
              ? 'blocked'
              : 'failed',
        model_used: result.modelUsed || null,
        prompt_preview: promptMeta.promptPreview || options.prompt.slice(0, 1200),
        response_text: result.text || null,
        response_structured: parsedStructured,
        error_message: result.error || null,
        duration_ms: result.durationMs,
      })
      .catch(() => {});
  }

  public async executeAgentTask(options: {
    agentRole: (typeof RESEARCH_TEAM)[number];
    prompt: string;
    requestId: string;
    workspaceId?: string;
    guildId?: string;
    timeoutMs?: number;
    taskType?: AgentTaskType;
    targetDomain?: string;
    campaignId?: string;
  }): Promise<GuildsAgentExecutionResult> {
    const startTime = Date.now();
    const workspaceId = options.workspaceId || 'default';
    await credentialVault.hydrateWorkspace(workspaceId);

    const finish = async (
      res: GuildsAgentExecutionResult,
      guildMeta?: { guildId?: string | null; guildName?: string | null }
    ): Promise<GuildsAgentExecutionResult> => {
      await this.recordExecutionToHistory(options, res, guildMeta);
      return res;
    };

    if (this.shouldUseDirectByok(workspaceId)) {
      const byokRes = await byokLlmRunner.executeAgentTask({
        agentRole: options.agentRole,
        prompt: options.prompt,
        requestId: options.requestId,
        workspaceId,
        timeoutMs: options.timeoutMs,
      });
      return finish(byokRes, { guildName: 'byok-direct-llm' });
    }

    const canFallbackToByok =
      this.getLlmRuntimeMode() === 'auto' &&
      Boolean(resolveWorkspaceLlmConfig(credentialVault.getCredentials(workspaceId)));

    if (!this.isGuildsRemoteEnabled()) {
      return finish({
        status: 'BLOCKED',
        durationMs: Date.now() - startTime,
        error: 'Guilds remote integration is disabled (GUILDS_INTEGRATION_ENABLED != true) and no personal BYOK LLM key is configured.',
      });
    }

    const readiness = await this.inspectGuildsReadiness(options.guildId);
    if (!readiness.reachable) {
      if (canFallbackToByok) {
        console.warn(
          `[GuildsAdapter] Guilds unreachable for "${options.agentRole}" (${readiness.error || 'offline'}); recovering via non-streaming workspace BYOK.`
        );
        const byokRes = await byokLlmRunner.executeAgentTask({
          agentRole: options.agentRole,
          prompt: options.prompt,
          requestId: options.requestId,
          workspaceId,
          timeoutMs: options.timeoutMs,
        });
        return finish({ ...byokRes, durationMs: Date.now() - startTime }, { guildName: 'byok-direct-llm' });
      }
      return finish({
        status: 'BLOCKED',
        durationMs: Date.now() - startTime,
        error: `Guilds orchestrator unreachable at ${this.baseUrl}: ${readiness.error || 'connection failed'}`,
      });
    }
    if (readiness.connectedModelProviders.length === 0) {
      return finish(
        {
          status: 'BLOCKED',
          durationMs: Date.now() - startTime,
          error: 'No LLM provider is connected in Guilds.',
        },
        { guildId: readiness.guildId, guildName: readiness.guildName }
      );
    }
    if (!readiness.guildFound || !readiness.guildId) {
      return finish({
        status: 'BLOCKED',
        durationMs: Date.now() - startTime,
        error: 'Guild "gtm-research-guild" is not provisioned in Guilds.',
      });
    }

    const agentInfo = readiness.agents.find((a) => a.roleName === options.agentRole);
    if (!agentInfo?.configured || !agentInfo.agentId) {
      return finish(
        {
          status: 'BLOCKED',
          durationMs: Date.now() - startTime,
          error: `Agent "${options.agentRole}" is not provisioned inside guild "${readiness.guildName}".`,
        },
        { guildId: readiness.guildId, guildName: readiness.guildName }
      );
    }

    const timeoutMs = options.timeoutMs ?? Math.min(Math.max(this.remoteRunTimeoutMs, 90000), 120000);
    const deadline = Date.now() + timeoutMs;

    let result = await this.executeSingleRemoteRunAttempt({
      agentRole: options.agentRole,
      agentId: agentInfo.agentId,
      agentModel: agentInfo.model || undefined,
      guildId: readiness.guildId,
      defaultModel: readiness.defaultModel,
      prompt: options.prompt,
      requestId: options.requestId,
      timeoutMs,
      deadline,
      startTime,
    });

    if (result.status === 'FAILED' && this.isTransientTransportError(result.error || '')) {
      const remainingMs = deadline - Date.now();
      const minRetryWindow = Math.min(20000, Math.floor(timeoutMs * 0.35));
      if (remainingMs >= minRetryWindow) {
        const backoffMs = timeoutMs < 10000 ? 40 : 750;
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        const retryDeadline =
          timeoutMs >= 30000 ? Math.max(deadline, Date.now() + 45000) : deadline;
        console.warn(
          `[GuildsAdapter] Retrying "${options.agentRole}" in Guilds after transient error: ${result.error}`
        );
        result = await this.executeSingleRemoteRunAttempt({
          agentRole: options.agentRole,
          agentId: agentInfo.agentId,
          agentModel: agentInfo.model || undefined,
          guildId: readiness.guildId,
          defaultModel: readiness.defaultModel,
          prompt: options.prompt,
          requestId: `${options.requestId}_r2`,
          timeoutMs,
          deadline: retryDeadline,
          startTime,
        });
      }

      if (result.status === 'FAILED' && this.isTransientTransportError(result.error || '') && canFallbackToByok) {
        console.warn(
          `[GuildsAdapter] Transient Guilds error persisted for "${options.agentRole}" (${result.error}); recovering via non-streaming workspace BYOK.`
        );
        const byokRes = await byokLlmRunner.executeAgentTask({
          agentRole: options.agentRole,
          prompt: options.prompt,
          requestId: `${options.requestId}_byok`,
          workspaceId,
          timeoutMs: Math.min(timeoutMs, 60000),
        });
        return finish(
          {
            ...byokRes,
            guildsRunId: byokRes.status === 'PASSED' ? byokRes.guildsRunId || result.guildsRunId : result.guildsRunId,
            durationMs: Date.now() - startTime,
          },
          { guildName: 'byok-direct-llm' }
        );
      }
    }

    return finish(result, { guildId: readiness.guildId, guildName: readiness.guildName });
  }

  private async findRunByMarker(agentId: string, marker: string): Promise<string | undefined> {
    const runs = await this.requestJson<RemoteRunRecord[]>(
      `${this.baseUrl}/api/agents/${encodeURIComponent(agentId)}/runs`
    );
    for (const run of runs.slice(0, 15)) {
      const runId = run.id || run.runId;
      if (!runId) continue;
      const messages = await this.requestJson<RemoteMessageRecord[]>(
        `${this.baseUrl}/api/runs/${encodeURIComponent(runId)}/messages`
      );
      if (this.hasMatchingCompanyPrompt(messages, marker)) {
        return runId;
      }
    }
    return undefined;
  }

  public async getResearchStatus(jobId: string): Promise<JobState | undefined> {
    return enrichmentOrchestrator.getJob(jobId);
  }

  private extractPromptMeta(userText: string): {
    requestId?: string;
    targetLabel?: string;
    promptPreview?: string;
  } {
    if (!userText) return {};
    const reqMatch = userText.match(/\[request_id:([^\]]+)\]/i);
    const requestId = reqMatch?.[1]?.trim();

    const userPromptMatch = userText.match(/User Prompt:\s*([^\n]+)/i);
    const domainMatch =
      userText.match(/target account\s+"[^"]+"\s+\(([^)]+)\)/i) ||
      userText.match(/below for\s+"[^"]+"\s+\(([^)]+)\)/i) ||
      userText.match(/output for\s+"[^"]+"\s+\(([^)]+)\)/i) ||
      userText.match(/Target company domain:\s*([^\s\n]+)/i) ||
      userText.match(/company research dossier for\s+([^\s.\n]+)/i) ||
      userText.match(/live research run for\s+([^\s,\n]+)/i) ||
      userText.match(/"domain"\s*:\s*"([a-z0-9.-]+\.[a-z]{2,})"/i) ||
      userText.match(/\(([a-z0-9.-]+\.[a-z]{2,})\)/i);

    let targetLabel = domainMatch?.[1]?.trim();
    if (!targetLabel && requestId?.startsWith('plan_')) {
      targetLabel = 'Query Planner Prompt';
    } else if (!targetLabel && requestId?.startsWith('wf_icp_')) {
      targetLabel = 'My Company ICP Workflow';
    } else if (!targetLabel && requestId?.startsWith('cmp_')) {
      targetLabel = 'Buyer Comparison';
    } else if (!targetLabel && requestId?.startsWith('diag_')) {
      targetLabel = 'Agent Diagnostic Check';
    }

    const cleanedPrompt = userText.replace(/^\[request_id:[^\]]+\]\s*/i, '').trim();
    const promptPreview = userPromptMatch?.[1]?.trim() || cleanedPrompt.slice(0, 600);

    return {
      requestId,
      targetLabel,
      promptPreview,
    };
  }

  public async getRecentGuildsWorkspaceRuns(
    limit: number = 16,
    guildId?: string,
    workspaceId: string = 'default'
  ): Promise<{
    guildId: string | null;
    guildName: string | null;
    runs: GuildsWorkspaceRunItem[];
  }> {
    if (!this.isGuildsRemoteEnabled()) {
      return { guildId: null, guildName: null, runs: [] };
    }

    const deadline = Date.now() + 8000;
    try {
      const { guild, agents } = await this.resolveResearchTeam(guildId || process.env.GUILDS_GUILD_ID);
      const agentEntries = Array.from(agents.entries());
      const perAgentLists = await Promise.all(
        agentEntries.map(async ([agentName, rec]) => {
          try {
            const runs = await this.requestJson<RemoteRunRecord[]>(
              `${this.baseUrl}/api/agents/${encodeURIComponent(rec.id)}/runs`,
              {},
              deadline
            );
            return runs.slice(0, 6).map((run) => ({ agentName, agentId: rec.id, run }));
          } catch {
            return [];
          }
        })
      );

      const merged = perAgentLists
        .flat()
        .filter((entry) => Boolean(entry.run.id || entry.run.runId))
        .sort((a, b) => {
          const ta = Date.parse(a.run.updated_at || a.run.created_at || '') || 0;
          const tb = Date.parse(b.run.updated_at || b.run.created_at || '') || 0;
          return tb - ta;
        })
        .slice(0, Math.max(1, Math.min(24, limit)));

      const detailed = await Promise.all(
        merged.map(async ({ agentName, agentId, run }): Promise<GuildsWorkspaceRunItem> => {
          const runId = (run.id || run.runId)!;
          const runError = this.errorFromRun(run);
          let promptMeta: { requestId?: string; targetLabel?: string; promptPreview?: string } = {};
          let assistantText: string | undefined;

          try {
            const messages = await this.requestJson<RemoteMessageRecord[]>(
              `${this.baseUrl}/api/runs/${encodeURIComponent(runId)}/messages`,
              {},
              deadline
            );
            const lastUser = [...messages].reverse().find((m) => m.payload?.role === 'user');
            if (lastUser) {
              promptMeta = this.extractPromptMeta(this.extractText(lastUser.payload?.content));
            }
            const lastAssistant = [...messages]
              .reverse()
              .find((m) => m.payload?.role === 'assistant');
            if (lastAssistant) {
              const extracted = this.extractText(lastAssistant.payload?.content);
              if (extracted) assistantText = extracted.slice(0, 3000);
            }
          } catch {
            // Leave messages empty if lookup times out
          }

          let status: GuildsWorkspaceRunItem['status'] = 'active';
          let errorText = runError?.message;
          if (runError || ['failed', 'cancelled', 'canceled'].includes(run.status || '')) {
            status = 'failed';
            if (!errorText && run.status) errorText = `Guilds run status: ${run.status}`;
          } else if (run.generating === true) {
            status = 'active';
          } else if (assistantText) {
            status = 'completed';
          } else if (run.status === 'completed' || run.generating === false) {
            status = 'failed';
            errorText = 'Run ended without an assistant response.';
          }

          let responseStructured: Record<string, any> | null = null;
          if (assistantText) {
            try {
              const obj = extractJsonObject(assistantText);
              if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
                responseStructured = obj as Record<string, any>;
              }
            } catch {
              // ignore non-JSON assistant response
            }
          }

          return {
            runId,
            agentId,
            agentName,
            guildId: guild.id,
            guildName: guild.name,
            status,
            requestId: promptMeta.requestId,
            targetLabel: promptMeta.targetLabel,
            promptPreview: promptMeta.promptPreview,
            response: assistantText,
            responseStructured,
            error: errorText,
            source: 'guilds_live',
            createdAt: run.created_at,
            updatedAt: run.updated_at || run.created_at,
          };
        })
      );

      // Sync live Guilds chats into SignalFlow's durable PostgreSQL agent_run_history
      await Promise.all(
        detailed
          .filter((item) => item.status !== 'active')
          .map((item) =>
            agentRunHistoryRepository
              .upsertRun({
                id: `hist_guilds_${workspaceId}_${item.runId}`.slice(0, 96),
                workspace_id: workspaceId,
                target_domain: item.targetLabel || null,
                task_type: item.requestId?.startsWith('plan_')
                  ? 'PLANNER'
                  : item.requestId?.startsWith('wf_')
                    ? 'ICP_WORKFLOW'
                    : item.requestId?.startsWith('diag_')
                      ? 'DIAGNOSTIC'
                      : 'TARGET_RESEARCH',
                agent_id: item.agentId,
                agent_name: item.agentName,
                guild_id: item.guildId,
                guild_name: item.guildName,
                guilds_run_id: item.runId,
                request_id: item.requestId || null,
                status: item.status,
                prompt_preview: item.promptPreview || null,
                response_text: item.response || null,
                response_structured: item.responseStructured || null,
                error_message: item.error || null,
                created_at: item.createdAt,
                updated_at: item.updatedAt,
              })
              .catch(() => {})
          )
      );

      return {
        guildId: guild.id,
        guildName: guild.name,
        runs: detailed,
      };
    } catch {
      return { guildId: null, guildName: null, runs: [] };
    }
  }
}

export const guildsAdapter = new GuildsAdapter();
