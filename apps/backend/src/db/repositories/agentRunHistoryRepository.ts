import { db } from '../connection.js';

export type AgentTaskType =
  | 'PLANNER'
  | 'TARGET_RESEARCH'
  | 'ICP_WORKFLOW'
  | 'BUYER_COMPARISON'
  | 'DIAGNOSTIC'
  | 'AGENT_TASK';

export interface AgentRunHistoryRecord {
  id: string;
  workspace_id: string;
  campaign_id?: string | null;
  target_domain?: string | null;
  task_type: AgentTaskType;
  agent_id?: string | null;
  agent_name: string;
  guild_id?: string | null;
  guild_name?: string | null;
  guilds_run_id?: string | null;
  request_id?: string | null;
  status: 'active' | 'completed' | 'failed' | 'blocked';
  model_used?: string | null;
  prompt_preview?: string | null;
  response_text?: string | null;
  response_structured?: Record<string, any> | null;
  error_message?: string | null;
  duration_ms?: number;
  created_at?: string;
  updated_at?: string;
}

export class AgentRunHistoryRepository {
  private fallbackRuns: Map<string, AgentRunHistoryRecord> = new Map();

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
    } catch {
      // ignore workspace check error
    }
  }

  public async upsertRun(input: AgentRunHistoryRecord): Promise<AgentRunHistoryRecord> {
    const nowIso = new Date().toISOString();
    const record: AgentRunHistoryRecord = {
      ...input,
      prompt_preview: input.prompt_preview ? input.prompt_preview.slice(0, 2000) : null,
      response_text: input.response_text ? input.response_text.slice(0, 12000) : null,
      error_message: input.error_message ? input.error_message.slice(0, 1000) : null,
      duration_ms: Math.max(0, Math.round(input.duration_ms || 0)),
      created_at: input.created_at || nowIso,
      updated_at: input.updated_at || nowIso,
    };

    const memKey = record.guilds_run_id
      ? `${record.workspace_id}:gr:${record.guilds_run_id}`
      : `${record.workspace_id}:id:${record.id}`;
    this.fallbackRuns.set(memKey, record);

    if (!(await this.ready())) {
      return record;
    }

    await this.ensureWorkspace(record.workspace_id);

    // If this run has a guilds_run_id, update any existing row matching (workspace_id, guilds_run_id) first
    // so subsequent ID-conflict upserts never trip agent_run_history_pkey.
    if (record.guilds_run_id) {
      const updateExistingSql = `
        UPDATE agent_run_history SET
          campaign_id = COALESCE($3, agent_run_history.campaign_id),
          target_domain = COALESCE($4, agent_run_history.target_domain),
          task_type = CASE
            WHEN agent_run_history.task_type = 'AGENT_TASK' THEN $5
            ELSE agent_run_history.task_type
          END,
          agent_id = COALESCE($6, agent_run_history.agent_id),
          guild_id = COALESCE($7, agent_run_history.guild_id),
          guild_name = COALESCE($8, agent_run_history.guild_name),
          request_id = COALESCE($9, agent_run_history.request_id),
          status = $10,
          model_used = COALESCE($11, agent_run_history.model_used),
          prompt_preview = COALESCE($12, agent_run_history.prompt_preview),
          response_text = COALESCE($13, agent_run_history.response_text),
          response_structured = COALESCE($14::jsonb, agent_run_history.response_structured),
          error_message = $15,
          duration_ms = GREATEST(agent_run_history.duration_ms, $16),
          updated_at = NOW()
        WHERE workspace_id = $1 AND guilds_run_id = $2
        RETURNING *;
      `;
      try {
        const upd = await db.query(updateExistingSql, [
          record.workspace_id,
          record.guilds_run_id,
          record.campaign_id || null,
          record.target_domain || null,
          record.task_type || 'AGENT_TASK',
          record.agent_id || null,
          record.guild_id || null,
          record.guild_name || null,
          record.request_id || null,
          record.status,
          record.model_used || null,
          record.prompt_preview || null,
          record.response_text || null,
          record.response_structured ? JSON.stringify(record.response_structured) : null,
          record.error_message || null,
          record.duration_ms || 0,
        ]);
        if (upd.rows?.[0]) return upd.rows[0];
      } catch (err: any) {
        console.warn('[AgentRunHistoryRepo] updateExisting(guilds_run_id) failed:', err?.message);
      }
    }

    const sqlById = `
      INSERT INTO agent_run_history (
        id, workspace_id, campaign_id, target_domain, task_type,
        agent_id, agent_name, guild_id, guild_name, guilds_run_id, request_id,
        status, model_used, prompt_preview, response_text, response_structured,
        error_message, duration_ms, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
        $12, $13, $14, $15, $16::jsonb, $17, $18, $19::timestamptz, NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        campaign_id = COALESCE(EXCLUDED.campaign_id, agent_run_history.campaign_id),
        target_domain = COALESCE(EXCLUDED.target_domain, agent_run_history.target_domain),
        guilds_run_id = COALESCE(EXCLUDED.guilds_run_id, agent_run_history.guilds_run_id),
        status = EXCLUDED.status,
        model_used = COALESCE(EXCLUDED.model_used, agent_run_history.model_used),
        prompt_preview = COALESCE(EXCLUDED.prompt_preview, agent_run_history.prompt_preview),
        response_text = COALESCE(EXCLUDED.response_text, agent_run_history.response_text),
        response_structured = COALESCE(EXCLUDED.response_structured, agent_run_history.response_structured),
        error_message = EXCLUDED.error_message,
        duration_ms = GREATEST(agent_run_history.duration_ms, EXCLUDED.duration_ms),
        updated_at = NOW()
      RETURNING *;
    `;

    try {
      const res = await db.query(sqlById, [
        record.id,
        record.workspace_id,
        record.campaign_id || null,
        record.target_domain || null,
        record.task_type || 'AGENT_TASK',
        record.agent_id || null,
        record.agent_name,
        record.guild_id || null,
        record.guild_name || null,
        record.guilds_run_id || null,
        record.request_id || null,
        record.status,
        record.model_used || null,
        record.prompt_preview || null,
        record.response_text || null,
        record.response_structured ? JSON.stringify(record.response_structured) : null,
        record.error_message || null,
        record.duration_ms || 0,
        record.created_at,
      ]);
      if (res.rows?.[0]) return res.rows[0];
    } catch (err: any) {
      console.warn('[AgentRunHistoryRepo] upsertRun(id) failed:', err?.message);
    }

    return record;
  }

  public async listRuns(
    workspaceId: string = 'default',
    options: { limit?: number; domain?: string; campaignId?: string } = {}
  ): Promise<AgentRunHistoryRecord[]> {
    const limit = Math.min(100, Math.max(1, options.limit || 40));

    if (await this.ready()) {
      const params: any[] = [workspaceId];
      let sql = `SELECT * FROM agent_run_history WHERE workspace_id = $1`;
      if (options.domain) {
        params.push(options.domain.toLowerCase().trim());
        sql += ` AND LOWER(target_domain) = $${params.length}`;
      }
      if (options.campaignId) {
        params.push(options.campaignId);
        sql += ` AND campaign_id = $${params.length}`;
      }
      params.push(limit);
      sql += ` ORDER BY COALESCE(updated_at, created_at) DESC LIMIT $${params.length};`;

      try {
        const res = await db.query(sql, params);
        return res.rows || [];
      } catch (err: any) {
        console.warn('[AgentRunHistoryRepo] listRuns failed:', err?.message);
        return [];
      }
    }

    return Array.from(this.fallbackRuns.values())
      .filter((r) => r.workspace_id === workspaceId)
      .filter((r) => !options.domain || r.target_domain?.toLowerCase() === options.domain.toLowerCase())
      .filter((r) => !options.campaignId || r.campaign_id === options.campaignId)
      .sort((a, b) => Date.parse(b.updated_at || b.created_at || '') - Date.parse(a.updated_at || a.created_at || ''))
      .slice(0, limit);
  }
}

export const agentRunHistoryRepository = new AgentRunHistoryRepository();
