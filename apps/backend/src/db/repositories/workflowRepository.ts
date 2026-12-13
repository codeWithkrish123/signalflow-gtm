import { db } from '../connection.js';

export type DiagnosticRunStatus = 'PASSED' | 'FAILED' | 'BLOCKED' | 'NOT_RUN';

export interface PersistedDiagnosticRun {
  id: string;
  workspace_id: string;
  agent_id: string;
  agent_name: string;
  mode: 'config' | 'live';
  status: DiagnosticRunStatus;
  duration_ms: number;
  model_used?: string | null;
  guilds_run_id?: string | null;
  summary: string;
  sanitized_error?: string | null;
  checks: any[];
  raw_output?: any;
  started_at: string;
  completed_at: string;
}

export type WorkflowRunStatus = 'RUNNING' | 'COMPLETED' | 'BLOCKED' | 'FAILED';

export interface WorkflowStageState {
  stage: 'COMPANY_INTELLIGENCE' | 'EVIDENCE_REVIEWER' | 'SCOUT_ICP';
  agentId: string;
  agentName: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'BLOCKED' | 'FAILED';
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  guildsRunId?: string | null;
  modelUsed?: string | null;
  error?: string | null;
  outputSummary?: string;
  output?: any;
}

export interface PersistedWorkflowRun {
  id: string;
  workspace_id: string;
  workflow_type: 'COMPANY_TO_ICP';
  idempotency_key?: string | null;
  status: WorkflowRunStatus;
  current_stage: string;
  input_payload: Record<string, any>;
  stages: WorkflowStageState[];
  output_icp_id?: string | null;
  error_message?: string | null;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
}

export class WorkflowRepository {
  private diagnosticMemory: PersistedDiagnosticRun[] = [];
  private workflowMemory: Map<string, PersistedWorkflowRun> = new Map();

  private async ready(): Promise<boolean> {
    if (db.isReady()) return true;
    return db.initialize().catch(() => false);
  }

  private async ensureWorkspace(workspaceId: string): Promise<void> {
    try {
      await db.query(
        `INSERT INTO workspaces (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING;`,
        [workspaceId]
      );
    } catch (err: any) {
      console.warn('[WorkflowRepo] ensureWorkspace failed:', err.message);
    }
  }

  public async saveDiagnosticRun(run: PersistedDiagnosticRun): Promise<{ persisted: boolean; run: PersistedDiagnosticRun }> {
    this.diagnosticMemory = [run, ...this.diagnosticMemory].slice(0, 100);

    if (!(await this.ready())) {
      return { persisted: false, run };
    }

    await this.ensureWorkspace(run.workspace_id);
    const sql = `
      INSERT INTO agent_diagnostic_runs (
        id, workspace_id, agent_id, agent_name, mode, status, duration_ms,
        model_used, guilds_run_id, summary, sanitized_error, checks, raw_output,
        started_at, completed_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15
      )
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        duration_ms = EXCLUDED.duration_ms,
        model_used = EXCLUDED.model_used,
        guilds_run_id = EXCLUDED.guilds_run_id,
        summary = EXCLUDED.summary,
        sanitized_error = EXCLUDED.sanitized_error,
        checks = EXCLUDED.checks,
        raw_output = EXCLUDED.raw_output,
        completed_at = EXCLUDED.completed_at
      RETURNING *;
    `;

    try {
      const res = await db.query(sql, [
        run.id,
        run.workspace_id,
        run.agent_id,
        run.agent_name,
        run.mode,
        run.status,
        Math.round(run.duration_ms || 0),
        run.model_used || null,
        run.guilds_run_id || null,
        run.summary,
        run.sanitized_error || null,
        JSON.stringify(run.checks || []),
        run.raw_output !== undefined ? JSON.stringify(run.raw_output) : null,
        run.started_at,
        run.completed_at,
      ]);
      return { persisted: true, run: res.rows?.[0] || run };
    } catch (err: any) {
      console.warn('[WorkflowRepo] saveDiagnosticRun DB error:', err.message);
      return { persisted: false, run };
    }
  }

  public async listDiagnosticRuns(workspaceId: string = 'default', limit: number = 40): Promise<PersistedDiagnosticRun[]> {
    if (await this.ready()) {
      try {
        const res = await db.query(
          `SELECT * FROM agent_diagnostic_runs
           WHERE workspace_id = $1
           ORDER BY completed_at DESC
           LIMIT $2;`,
          [workspaceId, limit]
        );
        if (res.rows) return res.rows;
      } catch (err: any) {
        console.warn('[WorkflowRepo] listDiagnosticRuns DB error:', err.message);
      }
    }

    return this.diagnosticMemory
      .filter((r) => r.workspace_id === workspaceId)
      .slice(0, limit);
  }

  public async getLatestDiagnosticByAgent(workspaceId: string = 'default'): Promise<Map<string, PersistedDiagnosticRun>> {
    const runs = await this.listDiagnosticRuns(workspaceId, 50);
    const map = new Map<string, PersistedDiagnosticRun>();
    for (const run of runs) {
      if (!map.has(run.agent_id)) {
        map.set(run.agent_id, run);
      }
    }
    return map;
  }

  public async findByIdempotencyKey(
    workspaceId: string,
    workflowType: string,
    idempotencyKey: string
  ): Promise<PersistedWorkflowRun | null> {
    if (await this.ready()) {
      try {
        const res = await db.query(
          `SELECT * FROM workflow_runs
           WHERE workspace_id = $1 AND workflow_type = $2 AND idempotency_key = $3
           LIMIT 1;`,
          [workspaceId, workflowType, idempotencyKey]
        );
        if (res.rows && res.rows[0]) {
          return res.rows[0];
        }
      } catch (err: any) {
        console.warn('[WorkflowRepo] findByIdempotencyKey DB error:', err.message);
      }
    }

    for (const wf of this.workflowMemory.values()) {
      if (wf.workspace_id === workspaceId && wf.workflow_type === workflowType && wf.idempotency_key === idempotencyKey) {
        return wf;
      }
    }
    return null;
  }

  public async saveWorkflowRun(run: PersistedWorkflowRun): Promise<{ persisted: boolean; run: PersistedWorkflowRun }> {
    const updated: PersistedWorkflowRun = { ...run, updated_at: new Date().toISOString() };
    this.workflowMemory.set(run.id, updated);

    if (!(await this.ready())) {
      return { persisted: false, run: updated };
    }

    await this.ensureWorkspace(run.workspace_id);
    const sql = `
      INSERT INTO workflow_runs (
        id, workspace_id, workflow_type, idempotency_key, status, current_stage,
        input_payload, stages, output_icp_id, error_message, created_at, updated_at, completed_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), $12
      )
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        current_stage = EXCLUDED.current_stage,
        stages = EXCLUDED.stages,
        output_icp_id = EXCLUDED.output_icp_id,
        error_message = EXCLUDED.error_message,
        updated_at = NOW(),
        completed_at = EXCLUDED.completed_at
      RETURNING *;
    `;

    try {
      const res = await db.query(sql, [
        updated.id,
        updated.workspace_id,
        updated.workflow_type,
        updated.idempotency_key || null,
        updated.status,
        updated.current_stage,
        JSON.stringify(updated.input_payload || {}),
        JSON.stringify(updated.stages || []),
        updated.output_icp_id || null,
        updated.error_message || null,
        updated.created_at,
        updated.completed_at || null,
      ]);
      const saved = res.rows?.[0] || updated;
      this.workflowMemory.set(saved.id, saved);
      return { persisted: true, run: saved };
    } catch (err: any) {
      console.warn('[WorkflowRepo] saveWorkflowRun DB error:', err.message);
      return { persisted: false, run: updated };
    }
  }

  public async getWorkflowRun(runId: string, workspaceId?: string): Promise<PersistedWorkflowRun | null> {
    if (await this.ready()) {
      try {
        const sql = workspaceId
          ? `SELECT * FROM workflow_runs WHERE id = $1 AND workspace_id = $2 LIMIT 1;`
          : `SELECT * FROM workflow_runs WHERE id = $1 LIMIT 1;`;
        const params = workspaceId ? [runId, workspaceId] : [runId];
        const res = await db.query(sql, params);
        if (res.rows && res.rows[0]) {
          return res.rows[0];
        }
      } catch (err: any) {
        console.warn('[WorkflowRepo] getWorkflowRun DB error:', err.message);
      }
    }

    const mem = this.workflowMemory.get(runId);
    if (!mem) return null;
    if (workspaceId && mem.workspace_id !== workspaceId) return null;
    return mem;
  }

  public async listWorkflowRuns(workspaceId: string = 'default', limit: number = 20): Promise<PersistedWorkflowRun[]> {
    if (await this.ready()) {
      try {
        const res = await db.query(
          `SELECT * FROM workflow_runs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT $2;`,
          [workspaceId, limit]
        );
        if (res.rows) return res.rows;
      } catch (err: any) {
        console.warn('[WorkflowRepo] listWorkflowRuns DB error:', err.message);
      }
    }

    return Array.from(this.workflowMemory.values())
      .filter((w) => w.workspace_id === workspaceId)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, limit);
  }
}

export const workflowRepository = new WorkflowRepository();
