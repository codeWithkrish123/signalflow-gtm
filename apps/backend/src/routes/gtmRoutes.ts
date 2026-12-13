import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { userCompanyProfiler } from '../services/userCompanyProfiler.js';
import { queryPlanner } from '../services/queryPlanner.js';
import { targetDiscoveryEngine } from '../services/targetDiscoveryEngine.js';
import { portfolioRepository } from '../db/repositories/portfolioRepository.js';
import { icpRepository } from '../db/repositories/icpRepository.js';
import { searchCampaignRepository } from '../db/repositories/searchCampaignRepository.js';
import { targetAccountRepository } from '../db/repositories/targetAccountRepository.js';
import { monitoringRepository } from '../db/repositories/monitoringRepository.js';
import { monitoringService } from '../services/monitoringService.js';
import { db } from '../db/connection.js';
import { executeGtmToolCall } from '../services/gtmMcpServer.js';
import { agentDiagnosticService } from '../services/agentDiagnosticService.js';
import { guildsAdapter } from '../services/guildsAdapter.js';
import { icpWorkflowService } from '../services/icpWorkflowService.js';
import { workflowRepository } from '../db/repositories/workflowRepository.js';
import { buyerComparisonService } from '../services/buyerComparisonService.js';
import { authService } from '../services/authService.js';
import { credentialVault } from '../services/credentialVault.js';
import { enrichmentOrchestrator } from '../services/enrichmentOrchestrator.js';
import { agentRunHistoryRepository } from '../db/repositories/agentRunHistoryRepository.js';
import {
  byokReadinessService,
  replyWithByokGateIfRequired,
} from '../services/byokReadinessService.js';
import { enforceAuthIpLimit, enforceHeavyWorkspaceLimit } from '../utils/rateLimit.js';

function enforceHeavyRouteThrottle(ws: string, reply: FastifyReply, maxPerWindow = 12, windowMs = 120_000): boolean {
  return enforceHeavyWorkspaceLimit(ws, reply, maxPerWindow, windowMs);
}

async function resolveWorkspaceOrReply(
  req: FastifyRequest,
  reply: FastifyReply,
  rawWorkspaceId?: unknown
): Promise<string | null> {
  return authService.resolveAuthorizedWorkspace(req, reply, rawWorkspaceId);
}

export async function registerGtmRoutes(fastify: FastifyInstance) {
  // --- 0. Database, Auth & Runtime Config ---
  fastify.get('/v1/db/status', async () => {
    return db.getStatus();
  });

  fastify.post('/v1/db/reconnect', async (req: FastifyRequest, reply: FastifyReply) => {
    if (authService.isAuthRequired() && !authService.getRequestSession(req)) {
      return reply.status(401).send({ error: 'Authentication required' });
    }
    const success = await db.initialize();
    return { success, status: db.getStatus() };
  });

  fastify.get('/v1/auth/me', async (req: FastifyRequest) => {
    const session = authService.getRequestSession(req);
    const ws = session?.workspaceId || (!authService.isAuthRequired() ? 'default' : null);
    let credentialsPayload: Record<string, any> | null = null;
    if (ws) {
      const state = await byokReadinessService.evaluateReadiness(ws, {
        checkLiveGuilds: true,
        autoHealGuildsSync: false,
      });
      credentialsPayload = {
        ...state.masked,
        llmReady: state.llmReady,
        searchReady: state.searchReady,
        enrichmentReady: state.enrichmentReady,
        executionReady: state.executionReady,
        missingCategories: state.missingCategories,
        missingDetails: state.missingDetails,
        guildsOnline: state.guildsOnline,
        guildsReachable: state.guildsReachable,
        guildsGuildFound: state.guildsGuildFound,
        guildsMissingAgents: state.guildsMissingAgents,
        guildsConnectedProviders: state.guildsConnectedProviders,
        guildsDefaultModel: state.guildsDefaultModel,
        directByokActive: state.directByokActive,
        directByokReady: state.masked.llmConfigured,
      };
    }
    return {
      authMode: authService.getAuthMode(),
      authRequired: authService.isAuthRequired(),
      byokStrictIsolation: credentialVault.isStrictIsolation(),
      llmRuntimeMode: guildsAdapter.getLlmRuntimeMode(),
      authenticated: Boolean(session),
      user: session,
      credentials: credentialsPayload,
    };
  });

  fastify.post('/v1/auth/signup', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!enforceAuthIpLimit(req, reply, 'signup')) return;
    const body = (req.body || {}) as { email?: string; password?: string; displayName?: string };
    try {
      const { user, token } = await authService.signup({
        email: body.email || '',
        password: body.password || '',
        displayName: body.displayName,
      });
      reply.header('Set-Cookie', authService.buildSessionCookieHeader(token));
      return reply.status(201).send({
        user,
        token,
        credentials: credentialVault.getMaskedCredentials(user.workspaceId),
      });
    } catch (err: any) {
      const msg = err?.message || 'Registration failed';
      const status = /already exists/i.test(msg) ? 409 : 400;
      return reply.status(status).send({ error: msg });
    }
  });

  fastify.post('/v1/auth/login', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!enforceAuthIpLimit(req, reply, 'login')) return;
    const body = (req.body || {}) as { email?: string; password?: string };
    try {
      const { user, token } = await authService.login({
        email: body.email || '',
        password: body.password || '',
      });
      await credentialVault.hydrateWorkspace(user.workspaceId);
      reply.header('Set-Cookie', authService.buildSessionCookieHeader(token));
      return reply.send({
        user,
        token,
        credentials: credentialVault.getMaskedCredentials(user.workspaceId),
      });
    } catch (err: any) {
      return reply.status(401).send({ error: err?.message || 'Invalid email or password.' });
    }
  });

  fastify.post('/v1/auth/logout', async (_req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Set-Cookie', authService.buildSessionCookieHeader('', true));
    return reply.send({ success: true });
  });

  // --- 0.1 Agent Health Center & Diagnostics ---
  fastify.get('/v1/agents/guilds-readiness', async (req: FastifyRequest) => {
    const session = authService.getRequestSession(req);
    const llmRuntimeMode = guildsAdapter.getLlmRuntimeMode();
    const remoteEnabled = guildsAdapter.isGuildsRemoteEnabled();

    if (authService.isAuthRequired() && !session) {
      return {
        reachable: false,
        remoteEnabled,
        baseUrl: null,
        orgId: null,
        defaultModel: null,
        connectedModelProviders: [],
        availableModels: [],
        guildFound: false,
        guildId: null,
        guildName: null,
        gtmConnectorStatus: 'unknown',
        agents: [],
        missingAgents: [],
        authRequired: true,
        authenticated: false,
        llmRuntimeMode,
        directByokActive: llmRuntimeMode === 'direct_byok' || !remoteEnabled,
        canExecuteLlm: false,
      };
    }

    const ws = session?.workspaceId || 'default';
    const state = await byokReadinessService.evaluateReadiness(ws, {
      checkLiveGuilds: true,
      autoHealGuildsSync: false,
    });
    const readiness = state.guildsReadiness || (await guildsAdapter.inspectGuildsReadiness());
    return {
      ...readiness,
      llmRuntimeMode,
      directByokActive: state.directByokActive,
      canExecuteLlm: state.llmReady,
    };
  });

  fastify.get('/v1/agents/latest-run', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = (req.query || {}) as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;

    await credentialVault.hydrateWorkspace(ws);
    const campaigns = await searchCampaignRepository.listCampaigns(ws);
    const latestCampaign = campaigns[0] || null;
    const minResearchedAt = latestCampaign?.created_at
      ? new Date(latestCampaign.created_at).toISOString()
      : undefined;

    const [latestTargets, latestEnrichmentJob, workflowRuns, pgHistoryRuns] = await Promise.all([
      targetAccountRepository.listTargetAccounts(ws, {
        campaignId: latestCampaign?.id,
        minResearchedAt,
        sort: 'recent',
      }),
      enrichmentOrchestrator.getLatestJobForWorkspace(ws),
      workflowRepository.listWorkflowRuns(ws, 1),
      agentRunHistoryRepository.listRuns(ws, { limit: 24 }),
    ]);

    const allowSharedGuildsFeed =
      guildsAdapter.isGuildsRemoteEnabled() &&
      !guildsAdapter.shouldUseDirectByok(ws) &&
      !credentialVault.isStrictIsolation();

    const liveGuildsWorkspace = allowSharedGuildsFeed
      ? await guildsAdapter.getRecentGuildsWorkspaceRuns(16, undefined, ws)
      : { guildId: null, guildName: null, runs: [] };

    // Merge durable PostgreSQL agent_run_history with live Guilds chats (deduped by runId)
    const mergedRunsMap = new Map<string, any>();
    for (const liveRun of liveGuildsWorkspace.runs) {
      mergedRunsMap.set(liveRun.runId, liveRun);
    }
    for (const h of pgHistoryRuns) {
      const key = h.guilds_run_id || h.id;
      const existing = mergedRunsMap.get(key);
      if (existing) {
        if (!existing.responseStructured && h.response_structured) {
          existing.responseStructured = h.response_structured;
        }
        if (!existing.targetLabel && h.target_domain) {
          existing.targetLabel = h.target_domain;
        }
        if (!existing.taskType && h.task_type) {
          existing.taskType = h.task_type;
        }
        if (!existing.modelUsed && h.model_used) {
          existing.modelUsed = h.model_used;
        }
      } else {
        mergedRunsMap.set(key, {
          runId: h.guilds_run_id || h.id,
          agentId: h.agent_id || h.agent_name,
          agentName: h.agent_name,
          guildId: h.guild_id || liveGuildsWorkspace.guildId || 'postgres-history',
          guildName: h.guild_name || liveGuildsWorkspace.guildName || 'PostgreSQL Agent History',
          status: h.status === 'blocked' ? 'failed' : h.status,
          taskType: h.task_type,
          modelUsed: h.model_used || undefined,
          requestId: h.request_id || undefined,
          targetLabel: h.target_domain || undefined,
          promptPreview: h.prompt_preview ? h.prompt_preview.slice(0, 600) : undefined,
          response: h.response_text ? h.response_text.slice(0, 3000) : undefined,
          responseStructured: h.response_structured || null,
          error: h.error_message || undefined,
          source: 'postgres_history',
          createdAt: h.created_at,
          updatedAt: h.updated_at || h.created_at,
        });
      }
    }

    const mergedRuns = Array.from(mergedRunsMap.values())
      .sort((a, b) => {
        const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
        const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
        return tb - ta;
      })
      .slice(0, 24);

    const directByokActive = guildsAdapter.shouldUseDirectByok(ws);

    return reply.send({
      workspaceId: ws,
      guildsBaseUrl:
        !directByokActive && guildsAdapter.isGuildsRemoteEnabled()
          ? process.env.GUILDS_BASE_URL || 'http://127.0.0.1:8080'
          : null,
      directByokActive,
      latestCampaign,
      latestTargets,
      latestEnrichmentJob: latestEnrichmentJob
        ? {
            id: latestEnrichmentJob.id,
            domain: latestEnrichmentJob.domain,
            status: latestEnrichmentJob.status,
            currentStep: latestEnrichmentJob.currentStep,
            guildsRun: latestEnrichmentJob.guildsRun,
            error: latestEnrichmentJob.error,
            createdAt: latestEnrichmentJob.createdAt,
            updatedAt: latestEnrichmentJob.updatedAt,
          }
        : null,
      latestWorkflowRun: workflowRuns[0] || null,
      guildsWorkspace: {
        guildId: liveGuildsWorkspace.guildId,
        guildName: liveGuildsWorkspace.guildName,
        runs: mergedRuns,
      },
      persistedHistoryCount: pgHistoryRuns.length,
    });
  });

  fastify.get('/v1/agents/history', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = (req.query || {}) as {
      workspaceId?: string;
      domain?: string;
      campaignId?: string;
      limit?: string;
    };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const limit = query.limit ? Number.parseInt(query.limit, 10) : 40;
    const runs = await agentRunHistoryRepository.listRuns(ws, {
      limit: Number.isFinite(limit) ? limit : 40,
      domain: query.domain,
      campaignId: query.campaignId,
    });
    return reply.send({
      workspaceId: ws,
      count: runs.length,
      runs,
    });
  });

  fastify.post('/v1/agents/provision', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body || {}) as { model?: string; workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    try {
      const result = await byokReadinessService.provisionGuildsForWorkspace(ws, body.model);
      return reply.send({
        success: true,
        synced: result.synced,
        provider: result.provider,
        model: result.model,
        readiness: result.readiness,
      });
    } catch (err: any) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      return reply.status(502).send({
        success: false,
        error: err?.message || 'Failed to provision Guilds research team',
      });
    }
  });

  fastify.get('/v1/agents/diagnostics', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { mode?: 'config' | 'live'; workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const mode = query.mode === 'live' ? 'live' : 'config';
    return agentDiagnosticService.runAllDiagnostics(mode, ws);
  });

  fastify.post('/v1/agents/diagnostics/run', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body || {}) as { agentId?: string; mode?: 'config' | 'live'; workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    const mode = body.mode === 'live' ? 'live' : 'config';

    if (mode === 'live') {
      if (!enforceHeavyRouteThrottle(ws, reply)) return;
      try {
        await byokReadinessService.assertReadyForExecution(ws, 'full');
      } catch (err) {
        if (replyWithByokGateIfRequired(err, reply)) return;
        throw err;
      }
    }

    if (body.agentId) {
      try {
        const report = await agentDiagnosticService.runSingleAgentDiagnostic(body.agentId, mode, ws);
        return reply.send(report);
      } catch (err: any) {
        return reply.status(400).send({ error: err.message });
      }
    }

    const overview = await agentDiagnosticService.runAllDiagnostics(mode, ws);
    return reply.send(overview);
  });

  fastify.get('/v1/agents/diagnostics/history', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    return agentDiagnosticService.getDiagnosticHistory(ws);
  });

  fastify.post('/v1/agents/diagnostics/e2e', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body || {}) as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    if (!enforceHeavyRouteThrottle(ws, reply)) return;
    try {
      await byokReadinessService.assertReadyForExecution(ws, 'full');
    } catch (err) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      throw err;
    }
    return agentDiagnosticService.runEndToEndWorkflowTest(ws);
  });

  // --- 0.2 Bounded ICP Workflow (Company Intelligence -> Evidence Reviewer -> Scout -> Pending ICP) ---
  fastify.post('/v1/workflows/icp-from-company', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body || {}) as {
      name?: string;
      domain?: string;
      productDescription?: string;
      workspaceId?: string;
      idempotencyKey?: string;
    };
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    try {
      await byokReadinessService.assertReadyForExecution(ws, 'full');
    } catch (err) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      throw err;
    }
    if (!enforceHeavyRouteThrottle(ws, reply)) return;

    try {
      const result = await icpWorkflowService.runCompanyToIcpWorkflow({
        name: body.name || '',
        domain: body.domain || '',
        productDescription: body.productDescription,
        workspaceId: ws,
        idempotencyKey: body.idempotencyKey,
      });
      return reply.send(result);
    } catch (err: any) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      return reply.status(400).send({
        error: err?.message || 'Workflow input validation failed',
      });
    }
  });

  fastify.get('/v1/workflows', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const runs = await workflowRepository.listWorkflowRuns(ws, 20);
    return reply.send(runs);
  });

  fastify.get('/v1/workflows/:runId', async (req: FastifyRequest, reply: FastifyReply) => {
    const { runId } = req.params as { runId: string };
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const run = await workflowRepository.getWorkflowRun(runId, ws);
    if (!run) {
      return reply.status(404).send({ error: `Workflow run ${runId} not found in workspace ${ws}` });
    }
    const stage1Completed =
      Array.isArray(run.stages) &&
      run.stages.some((s) => s.stage === 'COMPANY_INTELLIGENCE' && s.status === 'COMPLETED');
    const [portfolio, draftIcp] = await Promise.all([
      run.status === 'COMPLETED' || stage1Completed
        ? portfolioRepository.getUserCompany(ws)
        : Promise.resolve(null),
      run.output_icp_id ? icpRepository.getIcpById(run.output_icp_id, ws) : Promise.resolve(null),
    ]);
    return reply.send({ ...run, portfolio, draftIcp });
  });

  fastify.post('/v1/workflows/:runId/retry', async (req: FastifyRequest, reply: FastifyReply) => {
    const { runId } = req.params as { runId: string };
    const body = (req.body || {}) as { workspaceId?: string; async?: boolean };
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    try {
      await byokReadinessService.assertReadyForExecution(ws, 'full');
    } catch (err) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      throw err;
    }
    if (!enforceHeavyRouteThrottle(ws, reply)) return;

    try {
      if (body.async !== false) {
        const started = await icpWorkflowService.retryFailedWorkflowAsync(runId, ws);
        return reply.status(202).send(started);
      }
      const result = await icpWorkflowService.retryFailedWorkflow(runId, ws, { persistResults: true });
      return reply.send(result);
    } catch (err: any) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      const msg = err?.message || 'Failed to retry workflow';
      const status = /not found/i.test(msg) ? 404 : 400;
      return reply.status(status).send({ error: msg });
    }
  });

  // --- 1. Portfolio A (User Company Onboarding & Retrieval) ---
  const handleUserCompanyOnboard = async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as {
      name: string;
      domain: string;
      productDescription?: string;
      workspaceId?: string;
      async?: boolean;
      idempotencyKey?: string;
    };

    const ws = await resolveWorkspaceOrReply(req, reply, body?.workspaceId);
    if (!ws) return;

    if (!body || !body.domain || !body.name) {
      return reply.status(400).send({ error: 'Company name and domain are required' });
    }
    try {
      await byokReadinessService.assertReadyForExecution(ws, 'full');
    } catch (err) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      throw err;
    }
    if (!enforceHeavyRouteThrottle(ws, reply)) return;

    if (body.async) {
      const started = await userCompanyProfiler.startOnboardAsync({
        name: body.name,
        domain: body.domain,
        productDescription: body.productDescription,
        workspaceId: ws,
        idempotencyKey: body.idempotencyKey,
      });
      return reply.status(202).send(started);
    }

    try {
      const result = await userCompanyProfiler.profileAndOnboard({
        name: body.name,
        domain: body.domain,
        productDescription: body.productDescription,
        workspaceId: ws,
        idempotencyKey: body.idempotencyKey,
      });
      return reply.status(200).send(result);
    } catch (err: any) {
      return reply.status(502).send({
        error: err?.message || 'Guilds agent research failed for company onboarding.',
      });
    }
  };

  fastify.post('/v1/portfolio/user-company', handleUserCompanyOnboard);
  // Alias for backward compatibility with UI components
  fastify.post('/v1/portfolio/profile', handleUserCompanyOnboard);

  fastify.get('/v1/portfolio/user-company', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const portfolio = await userCompanyProfiler.getUserCompanyProfile(ws);
    if (!portfolio) {
      return reply.status(200).send(null);
    }
    return reply.send(portfolio);
  });

  fastify.put('/v1/portfolio/user-company', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as any;
    const ws = await resolveWorkspaceOrReply(req, reply, body?.workspace_id || body?.workspaceId);
    if (!ws) return;
    if (!body || !body.id) {
      return reply.status(400).send({ error: 'Portfolio ID is required' });
    }
    const updated = await portfolioRepository.upsertPortfolio({ ...body, workspace_id: ws });
    return reply.send(updated);
  });

  fastify.post('/v1/portfolio/user-company/reset', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    await portfolioRepository.deleteUserCompany(ws);
    await icpRepository.deleteWorkspaceIcps(ws);
    return reply.send({ success: true, message: 'User company portfolio and ICPs reset to clean slate' });
  });


  // --- 2. Stage 2: ICP Strategy & Versions ---
  fastify.get('/v1/icp/active', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const icp = await icpRepository.getActiveIcp(ws);
    return reply.send(icp);
  });

  fastify.post('/v1/icp/save', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as any;
    const ws = await resolveWorkspaceOrReply(req, reply, body?.workspace_id || body?.workspaceId);
    if (!ws) return;
    if (!body || !body.name || !body.service_offering) {
      return reply.status(400).send({ error: 'ICP name and service offering are required' });
    }
    const nextVersion = body.version || (await icpRepository.getNextVersion(ws));
    const saved = await icpRepository.saveIcpProfile({
      ...body,
      id: body.id || `icp_${Date.now().toString(36)}`,
      workspace_id: ws,
      version: nextVersion,
      status: body.status || 'APPROVED',
      is_active: body.status === 'PENDING_APPROVAL' || body.status === 'REJECTED' ? false : (body.is_active ?? true),
    });
    return reply.send(saved);
  });

  fastify.post('/v1/icp/:id/approve', async (req: FastifyRequest, reply: FastifyReply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as { workspaceId?: string; approvedBy?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    const approved = await icpRepository.approveIcp(id, ws, body.approvedBy || 'operator');
    if (!approved) {
      return reply.status(404).send({ error: `ICP profile ${id} not found in workspace ${ws}` });
    }
    return reply.send(approved);
  });

  fastify.post('/v1/icp/:id/reject', async (req: FastifyRequest, reply: FastifyReply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as { workspaceId?: string; reason?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    const rejected = await icpRepository.rejectIcp(id, ws, body.reason);
    if (!rejected) {
      return reply.status(404).send({ error: `ICP profile ${id} not found in workspace ${ws}` });
    }
    return reply.send(rejected);
  });

  fastify.get('/v1/icp/versions', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const versions = await icpRepository.listIcpVersions(ws);
    return reply.send(versions);
  });

  // --- 3. Stage 3: Natural Language Query Planner ---
  fastify.post('/v1/search/parse', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as { prompt: string; workspaceId?: string };
    if (!body || !body.prompt) {
      return reply.status(400).send({ error: 'Search prompt is required' });
    }
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    if (!enforceHeavyRouteThrottle(ws, reply)) return;
    try {
      await byokReadinessService.assertReadyForExecution(ws, 'full');
      const parsedPlan = await queryPlanner.parsePrompt(body.prompt, ws, { requireLlm: true });
      return reply.send(parsedPlan);
    } catch (err: any) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      return reply.status(502).send({ error: err?.message || 'Query planning via Guilds Scout failed.' });
    }
  });

  fastify.post('/v1/search/launch', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as {
      rawPrompt: string;
      parsedPlan: any;
      workspaceId?: string;
      icpProfileId?: string;
    };

    if (!body || !body.rawPrompt || !body.parsedPlan) {
      return reply.status(400).send({ error: 'rawPrompt and parsedPlan are required' });
    }

    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    try {
      await byokReadinessService.assertReadyForExecution(ws, 'full');
    } catch (err) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      throw err;
    }
    if (!enforceHeavyRouteThrottle(ws, reply)) return;

    const maxCountCap = authService.isAuthRequired() ? 8 : 10;
    const campaign = await queryPlanner.approveAndLaunchCampaign(
      body.rawPrompt,
      body.parsedPlan,
      ws,
      body.icpProfileId
    );

    // Launch discovery in the background (or execute synchronously up to maxCandidates)
    targetDiscoveryEngine.runDiscovery({
      campaignId: campaign.id,
      workspaceId: ws,
      maxCandidates: Math.min(maxCountCap, body.parsedPlan?.targetCount || 4),
    }).catch((err) => {
      console.error('[LaunchSearch] Discovery error:', err.message);
    });

    return reply.status(202).send({
      campaignId: campaign.id,
      status: 'APPROVED',
      message: 'Campaign launched. Real 4-agent discovery in progress.',
    });
  });

  fastify.get('/v1/search/campaigns', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const campaigns = await searchCampaignRepository.listCampaigns(ws);
    return reply.send(campaigns);
  });

  fastify.get('/v1/search/campaigns/latest', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const campaigns = await searchCampaignRepository.listCampaigns(ws);
    return reply.send(campaigns[0] || null);
  });

  // --- 4. Stage 5: Target Accounts & Dossiers ---
  fastify.get('/v1/targets', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as {
      workspaceId?: string;
      status?: string;
      campaignId?: string;
      scope?: 'latest_run' | 'all';
      sort?: 'priority' | 'recent';
      demo?: string;
    };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    if (query.demo === 'true') {
      return reply.send(targetAccountRepository.getDemoAccounts());
    }

    let resolvedCampaignId = query.campaignId;
    let minResearchedAt: string | undefined;

    if (!resolvedCampaignId && query.scope === 'latest_run') {
      const campaigns = await searchCampaignRepository.listCampaigns(ws);
      const latestCamp = campaigns[0];
      if (latestCamp) {
        resolvedCampaignId = latestCamp.id;
        minResearchedAt = latestCamp.created_at
          ? new Date(latestCamp.created_at).toISOString()
          : undefined;
      }
      // When no campaign exists yet, keep recently researched accounts visible without a 6-hour expiration cliff.
    }

    const accounts = await targetAccountRepository.listTargetAccounts(ws, {
      status: query.status,
      campaignId: resolvedCampaignId,
      minResearchedAt,
      sort: query.sort === 'recent' || query.scope === 'latest_run' ? 'recent' : 'priority',
    });
    return reply.send(accounts);
  });

  fastify.post('/v1/targets/compare-buyers', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body || {}) as {
      workspaceId?: string;
      accountIds?: string[];
      campaignId?: string;
      scope?: 'latest_run' | 'all';
      maxAccounts?: number;
    };
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    try {
      await byokReadinessService.assertReadyForExecution(ws, 'full');
    } catch (err) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      throw err;
    }
    if (!enforceHeavyRouteThrottle(ws, reply, 16)) return;

    try {
      const result = await buyerComparisonService.comparePipelineAccounts({
        workspaceId: ws,
        accountIds: body.accountIds,
        campaignId: body.campaignId,
        scope: body.scope,
        maxAccounts: body.maxAccounts,
        requireLlm: true,
      });
      return reply.send(result);
    } catch (err: any) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      return reply.status(502).send({ error: err?.message || 'Buyer comparison via Guilds Scout failed.' });
    }
  });

  fastify.delete('/v1/targets', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const count = await targetAccountRepository.clearAllAccounts(ws);
    return reply.send({
      success: true,
      deletedCount: count,
      message: `Cleared ${count} target accounts from PostgreSQL database.`,
    });
  });

  fastify.post('/v1/targets/:id/status', async (req: FastifyRequest, reply: FastifyReply) => {
    const { id } = req.params as { id: string };
    const body = req.body as { status: any; workspaceId?: string };
    if (!body || !body.status) {
      return reply.status(400).send({ error: 'Status is required' });
    }
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    const success = await targetAccountRepository.updateAccountStatus(id, body.status, ws);
    if (!success) {
      return reply.status(404).send({ error: 'Target account not found in your workspace' });
    }
    return reply.send({ success, id, status: body.status });
  });

  fastify.post('/v1/targets/audit-domain', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as {
      domain: string;
      name?: string;
      industry?: string;
      workspaceId?: string;
      forceRefresh?: boolean;
    };
    const ws = await resolveWorkspaceOrReply(req, reply, body?.workspaceId);
    if (!ws) return;
    try {
      await byokReadinessService.assertReadyForExecution(ws, 'full');
    } catch (err) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      throw err;
    }
    if (!enforceHeavyRouteThrottle(ws, reply)) return;
    if (!body || !body.domain) {
      return reply.status(400).send({ error: 'Domain is required' });
    }
    const cleanDomain = body.domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    try {
      const account = await targetDiscoveryEngine.auditTargetAccount({
        domain: cleanDomain,
        name: body.name || (cleanDomain.split('.')[0].charAt(0).toUpperCase() + cleanDomain.split('.')[0].slice(1)),
        industry: body.industry,
        workspaceId: ws,
        forceRefresh: body.forceRefresh ?? true,
      });
      return reply.send(account);
    } catch (err: any) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      return reply.status(502).send({ error: err?.message || `Live agent research failed for ${cleanDomain}` });
    }
  });

  fastify.get('/v1/targets/export', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const accounts = await targetAccountRepository.listTargetAccounts(ws);

    // Build CSV string
    const headers = ['Company', 'Domain', 'Industry', 'Employees', 'Priority Score', 'Fit Score', 'Intent Score', 'Status', 'Angle'];
    const rows = accounts.map((a) => [
      `"${a.name.replace(/"/g, '""')}"`,
      `"${a.domain}"`,
      `"${a.industry || ''}"`,
      a.employee_count || '',
      a.priority_score,
      a.fit_score,
      a.intent_score,
      `"${a.status}"`,
      `"${(a.recommended_angle || '').replace(/"/g, '""')}"`,
    ]);

    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    reply.header('Content-Type', 'text/csv');
    reply.header('Content-Disposition', 'attachment; filename="signalflow_gtm_leads.csv"');
    return reply.send(csv);
  });

  // --- 5. Stage 6: Monitoring & Workflows ---
  fastify.get('/v1/monitoring/schedules', async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const ws = await resolveWorkspaceOrReply(req, reply, query.workspaceId);
    if (!ws) return;
    const schedules = await monitoringRepository.listSchedules(ws);
    return reply.send(schedules);
  });

  fastify.post('/v1/monitoring/schedule', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as {
      accountId: string;
      frequency?: 'DAILY' | 'WEEKLY' | 'MONTHLY';
      workspaceId?: string;
      notes?: string;
    };

    if (!body || !body.accountId) {
      return reply.status(400).send({ error: 'accountId is required' });
    }

    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;

    const scheduleId = `mon_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const schedule = await monitoringRepository.upsertSchedule({
      id: scheduleId,
      workspace_id: ws,
      account_id: body.accountId,
      frequency: body.frequency || 'WEEKLY',
      alert_on_new_jobs: true,
      alert_on_tech_change: true,
      is_active: true,
      notes: body.notes || 'Weekly automated check for new data infrastructure jobs and tech signals.',
    });

    // Also mark account as MONITORED
    await targetAccountRepository.updateAccountStatus(body.accountId, 'MONITORED', ws);

    return reply.send(schedule);
  });

  fastify.post('/v1/monitoring/run-now', async (req: FastifyRequest, reply: FastifyReply) => {
    const ws = await resolveWorkspaceOrReply(req, reply);
    if (!ws) return;
    const runResult = await monitoringService.runDueChecks(ws);
    return runResult;
  });

  // --- 6. Direct GTM Research REST APIs (Direct connection without MCP) ---
  fastify.post('/v1/tools/execute', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body || {}) as { tool?: string; name?: string; args?: any; arguments?: any; workspaceId?: string };
    const toolName = body.tool || body.name;
    const toolArgs = body.args || body.arguments || {};
    const workspaceId = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!workspaceId) return;

    if (!toolName) {
      return reply.status(400).send({ error: 'Tool name is required (tool or name field)' });
    }

    try {
      const rawResult = await executeGtmToolCall(toolName, toolArgs, workspaceId);
      let parsed: any = rawResult;
      if (rawResult?.content?.[0]?.text) {
        try {
          parsed = JSON.parse(rawResult.content[0].text);
        } catch {
          parsed = rawResult.content[0].text;
        }
      }
      return reply.send({
        success: true,
        tool: toolName,
        data: parsed,
      });
    } catch (err: any) {
      return reply.status(500).send({
        success: false,
        tool: toolName,
        error: err.message || 'Execution error',
      });
    }
  });

  // Direct REST endpoints mapping cleanly to research operations:
  fastify.get('/v1/companies/search', async (req: FastifyRequest, reply: FastifyReply) => {
    const { query, limit = 5, workspaceId } = req.query as any;
    const ws = await resolveWorkspaceOrReply(req, reply, workspaceId);
    if (!ws) return;
    if (!query) return reply.status(400).send({ error: 'query parameter is required' });
    const raw = await executeGtmToolCall('search_companies', { query, limit: Number(limit) }, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.get('/v1/companies/:domain/profile', async (req: FastifyRequest, reply: FastifyReply) => {
    const { domain } = req.params as { domain: string };
    const { workspaceId } = req.query as any;
    const ws = await resolveWorkspaceOrReply(req, reply, workspaceId);
    if (!ws) return;
    const raw = await executeGtmToolCall('get_company_profile', { domain }, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.post('/v1/companies/research', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body || {}) as any;
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    if (!body.domain) return reply.status(400).send({ error: 'domain is required' });
    const raw = await executeGtmToolCall('research_company', body, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.get('/v1/companies/:domain/evidence', async (req: FastifyRequest, reply: FastifyReply) => {
    const { domain } = req.params as { domain: string };
    const { workspaceId } = req.query as any;
    const ws = await resolveWorkspaceOrReply(req, reply, workspaceId);
    if (!ws) return;
    const raw = await executeGtmToolCall('get_company_evidence', { domain }, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.get('/v1/companies/:domain/decision-makers', async (req: FastifyRequest, reply: FastifyReply) => {
    const { domain } = req.params as { domain: string };
    const { roles, limit = 5, workspaceId } = req.query as any;
    const ws = await resolveWorkspaceOrReply(req, reply, workspaceId);
    if (!ws) return;
    const roleList = typeof roles === 'string' ? roles.split(',').map((r: string) => r.trim()) : roles;
    const raw = await executeGtmToolCall('search_decision_makers', { domain, roles: roleList, limit: Number(limit) }, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.get('/v1/companies/:domain/signals', async (req: FastifyRequest, reply: FastifyReply) => {
    const { domain } = req.params as { domain: string };
    const { workspaceId } = req.query as any;
    const ws = await resolveWorkspaceOrReply(req, reply, workspaceId);
    if (!ws) return;
    const raw = await executeGtmToolCall('get_company_buying_signals', { domain }, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.get('/v1/companies/:domain/tech', async (req: FastifyRequest, reply: FastifyReply) => {
    const { domain } = req.params as { domain: string };
    const { workspaceId } = req.query as any;
    const ws = await resolveWorkspaceOrReply(req, reply, workspaceId);
    if (!ws) return;
    const raw = await executeGtmToolCall('get_technology_observations', { domain }, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.post('/v1/contacts/find-email', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body || {}) as any;
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    if (!body.domain || !body.fullName) return reply.status(400).send({ error: 'domain and fullName are required' });
    const raw = await executeGtmToolCall('find_business_email', body, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.post('/v1/contacts/verify-email', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body || {}) as any;
    const ws = await resolveWorkspaceOrReply(req, reply, body.workspaceId);
    if (!ws) return;
    if (!body.email) return reply.status(400).send({ error: 'email is required' });
    const raw = await executeGtmToolCall('verify_business_email', body, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.get('/v1/contacts/profile', async (req: FastifyRequest, reply: FastifyReply) => {
    const { domain, contactIdOrName, workspaceId } = req.query as any;
    const ws = await resolveWorkspaceOrReply(req, reply, workspaceId);
    if (!ws) return;
    if (!domain || !contactIdOrName) return reply.status(400).send({ error: 'domain and contactIdOrName are required' });
    const raw = await executeGtmToolCall('get_contact_profile', { domain, contactIdOrName }, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.get('/v1/companies/:domain/news', async (req: FastifyRequest, reply: FastifyReply) => {
    const { domain } = req.params as { domain: string };
    const { companyName, query, workspaceId } = req.query as any;
    const ws = await resolveWorkspaceOrReply(req, reply, workspaceId);
    if (!ws) return;
    const raw = await executeGtmToolCall('search_company_news', { domain, companyName, query }, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });

  fastify.get('/v1/providers/budget', async (req: FastifyRequest, reply: FastifyReply) => {
    const { workspaceId } = req.query as any;
    const ws = await resolveWorkspaceOrReply(req, reply, workspaceId);
    if (!ws) return;
    const raw = await executeGtmToolCall('get_provider_usage_budget', {}, ws);
    return reply.send(JSON.parse(raw.content[0].text));
  });
}
