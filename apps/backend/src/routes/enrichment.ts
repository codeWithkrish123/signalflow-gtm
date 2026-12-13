import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { ICPProfile, ICPProfileSchema } from '@signalflow/shared';
import { enrichmentOrchestrator } from '../services/enrichmentOrchestrator.js';
import { credentialVault } from '../services/credentialVault.js';
import { guildsAdapter } from '../services/guildsAdapter.js';
import { buyerComparisonService } from '../services/buyerComparisonService.js';
import { authService } from '../services/authService.js';
import {
  byokReadinessService,
  replyWithByokGateIfRequired,
} from '../services/byokReadinessService.js';
import { verifyByokLlmKey } from '../services/byokLlmRunner.js';
import { enforceHeavyWorkspaceLimit } from '../utils/rateLimit.js';

const DEFAULT_ICP: ICPProfile = {
  name: 'Default ICP',
  serviceOffering: 'AI Customer Support and Lead Automation',
  targetIndustries: ['Software', 'E-commerce', 'Internet', 'Financial Services', 'Database Warehouse', 'AI Infrastructure', 'ETL/ELT',],
  targetEmployeeRange: ['10-50', '50-200', '200-500'],
  targetRoles: ['CEO', 'Founder', 'VP Sales', 'Head of Customer Experience', 'COO', 'CTO'],
  requiredTechnologies: [],
  negativeTechnologies: [],
  weightFit: 0.4,
  weightIntent: 0.6,
};

export async function registerEnrichmentRoutes(fastify: FastifyInstance) {
  // 1. Trigger Enrichment Job (unified sequential 4-agent Guilds pipeline)
  fastify.post('/v1/enrich', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as {
      domain?: string;
      icp?: Partial<ICPProfile>;
      workspaceId?: string;
      forceRefresh?: boolean;
    };

    if (!body || !body.domain) {
      return reply.status(400).send({ error: 'domain is required' });
    }

    const workspaceId = await authService.resolveAuthorizedWorkspace(req, reply, body.workspaceId);
    if (!workspaceId) return;
    if (!enforceHeavyWorkspaceLimit(workspaceId, reply)) return;

    try {
      await byokReadinessService.assertReadyForExecution(workspaceId, 'full');
    } catch (err) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      throw err;
    }

    const icp: ICPProfile = {
      ...DEFAULT_ICP,
      ...(body.icp || {}),
    };

    const job = enrichmentOrchestrator.createJob(body.domain, icp, workspaceId, {
      forceRefresh: body.forceRefresh ?? true,
    });
    void enrichmentOrchestrator.runEnrichmentJob(job.id).catch((err) => {
      console.error('[EnrichRoute] Background enrichment failed:', err?.message || err);
    });

    return reply.status(202).send({
      jobId: job.id,
      domain: job.domain,
      status: job.status,
      streamUrl: `/v1/jobs/${job.id}/stream`,
    });
  });

  // 2. Poll Job Status / Get Dossier
  fastify.get('/v1/jobs/:jobId', async (req: FastifyRequest, reply: FastifyReply) => {
    const { jobId } = req.params as { jobId: string };
    const query = (req.query || {}) as { workspaceId?: string };
    const ws = await authService.resolveAuthorizedWorkspace(req, reply, query.workspaceId);
    if (!ws) return;

    const job = await enrichmentOrchestrator.getJobAsync(jobId);

    if (!job) {
      return reply.status(404).send({ error: `Job ${jobId} not found` });
    }

    if (authService.isAuthRequired() && job.workspaceId !== ws) {
      return reply.status(403).send({ error: 'Access denied for this enrichment job.' });
    }

    return reply.send({
      id: job.id,
      domain: job.domain,
      status: job.status,
      currentStep: job.currentStep,
      progressUpdates: job.progressUpdates,
      result: job.result,
      guildsRun: job.guildsRun,
      error: job.error,
    });
  });

  // 3. Server-Sent Events (SSE) Stream
  fastify.get('/v1/jobs/:jobId/stream', async (req: FastifyRequest, reply: FastifyReply) => {
    const { jobId } = req.params as { jobId: string };
    const query = (req.query || {}) as { workspaceId?: string };
    const ws = await authService.resolveAuthorizedWorkspace(req, reply, query.workspaceId);
    if (!ws) return;

    const job = await enrichmentOrchestrator.getJobAsync(jobId);

    if (!job) {
      return reply.status(404).send({ error: `Job ${jobId} not found` });
    }
    if (authService.isAuthRequired() && job.workspaceId !== ws) {
      return reply.status(403).send({ error: 'Access denied for this enrichment stream.' });
    }

    // Hijack Fastify lifecycle to take manual control of the raw HTTP stream
    reply.hijack();

    // Configure SSE Headers (respect ALLOWED_ORIGINS when set, never wildcard with credentials in production)
    const allowedOriginsRaw = (process.env.ALLOWED_ORIGINS || '').trim();
    const allowedOrigins = allowedOriginsRaw
      ? allowedOriginsRaw.split(',').map((o) => o.trim()).filter(Boolean)
      : [];
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const corsOrigin =
      allowedOrigins.length > 0
        ? allowedOrigins.includes(reqOrigin)
          ? reqOrigin
          : undefined
        : process.env.NODE_ENV === 'production'
          ? undefined
          : reqOrigin || '*';

    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
    reply.raw.setHeader('Connection', 'keep-alive');
    if (corsOrigin) {
      reply.raw.setHeader('Access-Control-Allow-Origin', corsOrigin);
      reply.raw.setHeader('Vary', 'Origin');
    }
    reply.raw.setHeader('X-Accel-Buffering', 'no');
    reply.raw.flushHeaders?.();

    let isClosed = false;

    const safeWrite = (data: any) => {
      if (isClosed || reply.raw.writableEnded || reply.raw.destroyed) return;
      try {
        reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
      } catch {
        isClosed = true;
      }
    };

    const safeEnd = () => {
      if (isClosed || reply.raw.writableEnded || reply.raw.destroyed) return;
      isClosed = true;
      try {
        reply.raw.end();
      } catch {
        // ignore
      }
    };

    let cleanedUp = false;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (keepaliveTimer) clearInterval(keepaliveTimer);
      enrichmentOrchestrator.removeListener(`progress:${jobId}`, onProgress);
      safeEnd();
    };

    const onProgress = (update: any) => {
      safeWrite(update);
      if (update.isFinished) {
        cleanup();
      }
    };

    // Send initial backlog of updates
    for (const update of job.progressUpdates) {
      safeWrite(update);
    }

    if (job.status === 'completed' || job.status === 'failed') {
      safeWrite({ isFinished: true, result: job.result });
      safeEnd();
      return;
    }

    enrichmentOrchestrator.on(`progress:${jobId}`, onProgress);
    keepaliveTimer = setInterval(() => {
      if (!isClosed && !reply.raw.writableEnded && !reply.raw.destroyed) {
        try {
          reply.raw.write(': keepalive\n\n');
        } catch {
          cleanup();
        }
      }
    }, 12000);

    req.raw.on('close', cleanup);
    req.raw.on('error', cleanup);
    reply.raw.on('close', cleanup);
    reply.raw.on('error', cleanup);
  });

  // 4. BYOK Credentials Management (Supports both /v1/credentials and /v1/credential)
  const buildCredentialsResponse = async (workspaceId: string) => {
    const state = await byokReadinessService.evaluateReadiness(workspaceId);
    return {
      ...state.masked,
      llmReady: state.llmReady,
      searchReady: state.searchReady,
      enrichmentReady: state.enrichmentReady,
      executionReady: state.executionReady,
      missingCategories: state.missingCategories,
      missingDetails: state.missingDetails,
      authMode: authService.getAuthMode(),
      authRequired: authService.isAuthRequired(),
      llmRuntimeMode: guildsAdapter.getLlmRuntimeMode(),
      directByokReady: state.masked.llmConfigured,
      directByokActive: state.directByokActive,
      guildsIntegrationEnabled: guildsAdapter.isGuildsRemoteEnabled(),
      guildsOnline: state.guildsOnline,
      guildsReachable: state.guildsReachable,
      guildsGuildFound: state.guildsGuildFound,
      guildsMissingAgents: state.guildsMissingAgents,
      guildsConnectedProviders: state.guildsConnectedProviders,
      guildsDefaultModel: state.guildsDefaultModel,
      guildsMcpEndpoint: '/mcp/sse',
    };
  };

  const handleGetCredentials = async (req: FastifyRequest, reply: FastifyReply) => {
    const query = req.query as { workspaceId?: string };
    const workspaceId = await authService.resolveAuthorizedWorkspace(req, reply, query.workspaceId);
    if (!workspaceId) return;

    const payload = await buildCredentialsResponse(workspaceId);
    return reply.send(payload);
  };

  const handlePostCredentials = async (req: FastifyRequest, reply: FastifyReply) => {
    const body = (req.body || {}) as any;
    const workspaceId = await authService.resolveAuthorizedWorkspace(req, reply, body?.workspaceId);
    if (!workspaceId) return;

    await credentialVault.hydrateWorkspace(workspaceId);
    const previousCreds = { ...credentialVault.getCredentials(workspaceId) };

    try {
      if (body?.clearAll === true) {
        await credentialVault.clearAllWorkspaceKeysAsync(workspaceId);
        if (byokReadinessService.shouldSyncToGuilds()) {
          await guildsAdapter.clearGuildsModelProviders();
        }
        const credentials = await buildCredentialsResponse(workspaceId);
        return reply.send({
          success: true,
          cleared: true,
          credentials,
        });
      }

      const incomingLlmKeySubmitted = Boolean(
        body?.openrouterApiKey?.trim() ||
          body?.openaiApiKey?.trim() ||
          body?.geminiApiKey?.trim()
      );
      const syncToGuilds = byokReadinessService.shouldSyncToGuilds();

      if (!syncToGuilds && incomingLlmKeySubmitted) {
        const submittedPairs: Array<{ provider: 'openrouter' | 'openai' | 'gemini'; key: string }> = [];
        if (body?.openrouterApiKey?.trim()) {
          submittedPairs.push({ provider: 'openrouter', key: body.openrouterApiKey.trim() });
        }
        if (body?.openaiApiKey?.trim()) {
          submittedPairs.push({ provider: 'openai', key: body.openaiApiKey.trim() });
        }
        if (body?.geminiApiKey?.trim()) {
          submittedPairs.push({ provider: 'gemini', key: body.geminiApiKey.trim() });
        }

        for (const pair of submittedPairs) {
          const check = await verifyByokLlmKey(pair.provider, pair.key);
          if (check.rejected) {
            return reply.status(422).send({
              code: 'INVALID_BYOK_LLM_KEY',
              error: check.reason || `Provider ${pair.provider} rejected the supplied AI API key.`,
            });
          }
        }
      }

      const updated = await credentialVault.saveCredentialsAsync(workspaceId, body);

      let guildsSync: { synced: boolean; provider?: string; model?: string; warning?: string } = {
        synced: false,
      };

      const hasAnyLlmNow = Boolean(
        updated.openrouterApiKey?.trim() ||
          updated.openaiApiKey?.trim() ||
          updated.geminiApiKey?.trim()
      );

      if (syncToGuilds && (incomingLlmKeySubmitted || hasAnyLlmNow)) {
        try {
          const synced = await byokReadinessService.syncWorkspaceCredentialsWithGuilds(
            workspaceId,
            updated
          );
          guildsSync = {
            synced: synced.synced,
            provider: synced.provider,
            model: synced.model,
          };
        } catch (syncErr: any) {
          const msg = syncErr?.message || 'Could not verify LLM key with Guilds.';
          const isRejectedKey = /rejected the key|did not accept the key|HTTP 422|HTTP 401|HTTP 403/i.test(msg);
          if (incomingLlmKeySubmitted && isRejectedKey) {
            const credFields = [
              'apolloApiKey',
              'hunterApiKey',
              'tavilyApiKey',
              'serperApiKey',
              'firecrawlApiKey',
              'openrouterApiKey',
              'geminiApiKey',
              'openaiApiKey',
            ] as const;
            const clearKeys = credFields.filter(
              (field) =>
                !previousCreds[field]?.trim() &&
                typeof body?.[field] === 'string' &&
                body[field].trim().length > 0
            );
            await credentialVault.saveCredentialsAsync(workspaceId, {
              ...previousCreds,
              clearKeys,
            });
            return reply.status(422).send({
              code: 'INVALID_BYOK_LLM_KEY',
              error: `Guilds rejected the supplied AI API key: ${msg}`,
            });
          }
          guildsSync = { synced: false, warning: msg };
        }
      }

      const credentials = await buildCredentialsResponse(workspaceId);
      return reply.send({
        success: true,
        guildsSync,
        credentials,
      });
    } catch (err: any) {
      return reply.status(500).send({
        error: err?.message || 'Failed to persist encrypted workspace credentials',
      });
    }
  };

  fastify.get('/v1/credentials', handleGetCredentials);
  fastify.get('/v1/credential', handleGetCredentials);
  fastify.post('/v1/credentials', handlePostCredentials);
  fastify.post('/v1/credential', handlePostCredentials);

  // 5. Compare Multiple Accounts (runs sequentially per domain to obey Guilds 1-active-run-per-agent admission limit)
  fastify.post('/v1/compare', async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as {
      domains?: string[];
      icp?: Partial<ICPProfile>;
      workspaceId?: string;
    };
    const workspaceId = await authService.resolveAuthorizedWorkspace(req, reply, body?.workspaceId);
    if (!workspaceId) return;
    if (!enforceHeavyWorkspaceLimit(workspaceId, reply)) return;

    if (!body || !body.domains || !Array.isArray(body.domains) || body.domains.length === 0) {
      return reply.status(400).send({ error: 'domains array is required' });
    }

    try {
      await byokReadinessService.assertReadyForExecution(workspaceId, 'full');
    } catch (err) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      throw err;
    }

    const cleanDomains = body.domains
      .map((d) => d.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
      .filter(Boolean)
      .slice(0, 5); // limit to max 5

    const icp: ICPProfile = {
      ...DEFAULT_ICP,
      ...(body.icp || {}),
    };

    const validDossiers: Array<Awaited<ReturnType<typeof enrichmentOrchestrator.runEnrichmentJob>>> = [];
    let lastErrMessage: string | null = null;
    for (const domain of cleanDomains) {
      try {
        const job = enrichmentOrchestrator.createJob(domain, icp, workspaceId, { forceRefresh: true });
        const dossier = await enrichmentOrchestrator.runEnrichmentJob(job.id);
        validDossiers.push(dossier);
      } catch (err) {
        if (replyWithByokGateIfRequired(err, reply)) return;
        lastErrMessage = (err as Error).message;
        console.warn(`Comparison failed for ${domain}:`, lastErrMessage);
      }
    }

    if (validDossiers.length === 0) {
      return reply.status(502).send({
        error: lastErrMessage || 'Failed to research any of the requested domains with Guilds agents.',
      });
    }

    try {
      const comparisonResult = await buyerComparisonService.compareDossiersWithBuyerContext(
        validDossiers,
        icp,
        workspaceId,
        { requireLlm: true }
      );
      return reply.send(comparisonResult);
    } catch (err: any) {
      if (replyWithByokGateIfRequired(err, reply)) return;
      return reply.status(502).send({ error: err?.message || 'Comparison synthesis failed.' });
    }
  });
}
