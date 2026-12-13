import { EventEmitter } from 'events';
import {
  ICPProfile,
  Dossier,
  JobProgressUpdate,
  JobStep,
} from '@signalflow/shared';
import { db } from '../db/connection.js';
import { executeGtmToolCall } from './gtmMcpServer.js';
import { targetResearchService, TargetGuildsRunSummary } from './targetResearchService.js';

export interface JobState {
  id: string;
  domain: string;
  icp: ICPProfile;
  workspaceId: string;
  forceRefresh?: boolean;
  status: 'pending' | 'running' | 'completed' | 'failed';
  currentStep: JobStep;
  progressUpdates: JobProgressUpdate[];
  result?: Dossier;
  guildsRun?: {
    guildName?: string;
    status: 'pending' | 'active' | 'completed' | 'partial' | 'failed' | 'unavailable';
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
  };
  error?: string;
  createdAt: string;
  updatedAt: string;
}

class EnrichmentOrchestrator extends EventEmitter {
  private jobs: Map<string, JobState> = new Map();
  private dossierCache: Map<string, { dossier: Dossier; cachedAt: number }> = new Map();
  private readonly CACHE_TTL_MS = 1000 * 60 * 15; // 15 min optional short cache when forceRefresh is false

  public createJob(
    domain: string,
    icp: ICPProfile,
    workspaceId: string = 'default',
    options: { forceRefresh?: boolean } = {}
  ): JobState {
    const cleanDomain = domain.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const jobId = `job_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const job: JobState = {
      id: jobId,
      domain: cleanDomain,
      icp,
      workspaceId,
      forceRefresh: options.forceRefresh,
      status: 'pending',
      currentStep: 'INIT',
      progressUpdates: [],
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.set(jobId, job);
    void this.persistJobState(job);
    return job;
  }

  private async persistJobState(job: JobState): Promise<void> {
    if (!db.isReady()) return;
    try {
      await db.query(
        `INSERT INTO workspaces (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING;`,
        [job.workspaceId]
      );
      await db.query(
        `INSERT INTO enrichment_jobs (
           id, workspace_id, domain, status, current_step, progress_updates, result, guilds_run, error, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9, $10::timestamptz, $11::timestamptz)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           current_step = EXCLUDED.current_step,
           progress_updates = EXCLUDED.progress_updates,
           result = EXCLUDED.result,
           guilds_run = EXCLUDED.guilds_run,
           error = EXCLUDED.error,
           updated_at = EXCLUDED.updated_at;`,
        [
          job.id,
          job.workspaceId,
          job.domain,
          job.status,
          job.currentStep,
          JSON.stringify(job.progressUpdates || []),
          job.result ? JSON.stringify(job.result) : null,
          job.guildsRun ? JSON.stringify(job.guildsRun) : null,
          job.error || null,
          job.createdAt,
          job.updatedAt,
        ]
      );
    } catch (err: any) {
      console.warn(`[EnrichmentOrchestrator] Persist job failed (${job.id}):`, err?.message);
    }
  }

  public getJob(jobId: string): JobState | undefined {
    return this.jobs.get(jobId);
  }

  public async getJobAsync(jobId: string): Promise<JobState | undefined> {
    const inMem = this.jobs.get(jobId);
    if (inMem) return inMem;
    if (!db.isReady()) return undefined;
    try {
      const res = await db.query(
        `SELECT id, workspace_id, domain, status, current_step, progress_updates, result, guilds_run, error, created_at, updated_at
         FROM enrichment_jobs WHERE id = $1 LIMIT 1;`,
        [jobId]
      );
      const row = res.rows[0];
      if (!row) return undefined;
      return {
        id: row.id,
        domain: row.domain,
        icp: {
          name: 'Saved ICP',
          serviceOffering: '',
          targetIndustries: [],
          targetEmployeeRange: [],
          targetRoles: [],
          requiredTechnologies: [],
          negativeTechnologies: [],
          weightFit: 0.4,
          weightIntent: 0.6,
        },
        workspaceId: row.workspace_id,
        status: row.status,
        currentStep: row.current_step,
        progressUpdates: row.progress_updates || [],
        result: row.result || undefined,
        guildsRun: row.guilds_run || undefined,
        error: row.error || undefined,
        createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
      };
    } catch {
      return undefined;
    }
  }

  public async getLatestJobForWorkspace(workspaceId: string = 'default'): Promise<JobState | undefined> {
    let latestMem: JobState | undefined;
    for (const job of this.jobs.values()) {
      if (job.workspaceId !== workspaceId) continue;
      if (!latestMem || job.updatedAt > latestMem.updatedAt) {
        latestMem = job;
      }
    }
    if (latestMem) return latestMem;
    if (!db.isReady()) return undefined;
    try {
      const res = await db.query(
        `SELECT id, workspace_id, domain, status, current_step, progress_updates, result, guilds_run, error, created_at, updated_at
         FROM enrichment_jobs WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 1;`,
        [workspaceId]
      );
      const row = res.rows?.[0];
      if (!row) return undefined;
      return {
        id: row.id,
        domain: row.domain,
        icp: {
          name: 'Saved ICP',
          serviceOffering: '',
          targetIndustries: [],
          targetEmployeeRange: [],
          targetRoles: [],
          requiredTechnologies: [],
          negativeTechnologies: [],
          weightFit: 0.4,
          weightIntent: 0.6,
        },
        workspaceId: row.workspace_id,
        status: row.status,
        currentStep: row.current_step,
        progressUpdates: row.progress_updates || [],
        result: row.result || undefined,
        guildsRun: row.guilds_run || undefined,
        error: row.error || undefined,
        createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
      };
    } catch {
      return undefined;
    }
  }

  public async callMcpTool<T>(name: string, args: Record<string, any>, workspaceId: string = 'default'): Promise<T> {
    const result = await executeGtmToolCall(name, args, workspaceId);
    if (!result || !result.content || !result.content[0] || !result.content[0].text) {
      throw new Error(`MCP tool '${name}' returned invalid response format.`);
    }
    return JSON.parse(result.content[0].text) as T;
  }

  /**
   * Coordinates live research for a target company through the unified Guilds 4-agent pipeline
   * and external providers (Hunter, Apollo, Firecrawl, Tavily/Serper, ATS, DNS, HTTP).
   */
  public async runEnrichmentJob(jobId: string): Promise<Dossier> {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error(`Job ${jobId} not found`);

    job.status = 'running';
    const domain = job.domain;
    const workspaceId = job.workspaceId;

    const emitUpdate = (step: JobStep, stepNumber: number, message: string, isFinished = false, result?: Dossier) => {
      const update: JobProgressUpdate = {
        jobId,
        step,
        stepNumber,
        totalSteps: 5,
        message,
        timestamp: new Date().toISOString(),
        companyDomain: domain,
        isFinished,
        result,
      };
      job.currentStep = step;
      job.progressUpdates.push(update);
      job.updatedAt = update.timestamp;
      this.emit(`progress:${jobId}`, update);
      if (isFinished) {
        void this.persistJobState(job);
      }
    };

    try {
      const cached = !job.forceRefresh ? this.dossierCache.get(`${workspaceId}:${domain}`) : undefined;
      if (cached && Date.now() - cached.cachedAt < this.CACHE_TTL_MS) {
        job.result = cached.dossier;
        job.status = 'completed';
        emitUpdate(
          'COMPLETED',
          5,
          `Loaded recent verified intelligence for ${cached.dossier.company.name} (${cached.dossier.researchSource || 'GUILDS_4_AGENT'}).`,
          true,
          cached.dossier
        );
        return cached.dossier;
      }

      const { dossier, guildsRun } = await targetResearchService.researchAndPersistTarget({
        domain,
        workspaceId,
        icpOverride: job.icp,
        forceRefresh: job.forceRefresh,
        onProgress: (progress) => {
          if (progress.guildsRun) {
            job.guildsRun = progress.guildsRun as TargetGuildsRunSummary;
          }
          if (progress.step !== 'COMPLETED') {
            emitUpdate(progress.step, progress.stepNumber, progress.message);
            void this.persistJobState(job);
          }
        },
      });

      job.guildsRun = guildsRun;
      job.result = dossier;
      job.status = 'completed';
      this.dossierCache.set(`${workspaceId}:${domain}`, { dossier, cachedAt: Date.now() });
      await this.persistJobState(job);

      emitUpdate(
        'COMPLETED',
        5,
        `[gtm-scout] Guild 4-agent intelligence dossier ready for ${dossier.company.name}! Priority: ${dossier.scores.priorityScore}%.`,
        true,
        dossier
      );

      return dossier;
    } catch (err: any) {
      job.status = 'failed';
      job.error = err.message;
      await this.persistJobState(job);
      emitUpdate('FAILED', 5, `Enrichment mission failed: ${job.error}`, true);
      throw err;
    }
  }
}

export const enrichmentOrchestrator = new EnrichmentOrchestrator();
