import { db } from '../connection.js';

export interface CampaignPlannerRunSummary {
  agentName: 'gtm-scout';
  agentId?: string;
  runId?: string;
  status: 'completed' | 'deterministic' | 'failed';
  modelUsed?: string;
  response?: string;
}

export interface CampaignTargetAgentActivity {
  domain: string;
  name: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  error?: string;
  guildsRun?: {
    guildName?: string;
    status: string;
    response?: string;
    error?: string;
    agents: Array<{
      agentName: string;
      agentId?: string;
      runId?: string;
      status: string;
      response?: string;
      error?: string;
    }>;
  };
}

export interface CampaignGuildsActivity {
  plannerRun?: CampaignPlannerRunSummary;
  targets?: CampaignTargetAgentActivity[];
  updatedAt?: string;
}

export interface SearchCampaignRecord {
  id: string;
  workspace_id: string;
  icp_profile_id?: string;
  name: string;
  raw_prompt: string;
  parsed_criteria: Record<string, any>;
  status: 'PENDING' | 'APPROVED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  target_count: number;
  discovered_count: number;
  credit_budget: number;
  credits_used: number;
  current_target?: string | null;
  error_message?: string;
  guilds_activity?: CampaignGuildsActivity;
  created_at?: string;
  updated_at?: string;
}

export class SearchCampaignRepository {
  private fallbackCache: Map<string, SearchCampaignRecord> = new Map();

  private async ensureWorkspace(workspaceId: string): Promise<void> {
    await db.query(
      `INSERT INTO workspaces (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING;`,
      [workspaceId]
    );
  }

  public async createCampaign(campaign: SearchCampaignRecord): Promise<SearchCampaignRecord> {
    const safeName = (campaign.name || 'Search Campaign').trim();
    this.fallbackCache.set(campaign.id, { ...campaign, name: safeName, updated_at: new Date().toISOString() });
    await this.ensureWorkspace(campaign.workspace_id);

    const sql = `
      INSERT INTO search_campaigns (
        id, workspace_id, icp_profile_id, name, raw_prompt, parsed_criteria,
        status, target_count, discovered_count, credit_budget, credits_used, current_target, guilds_activity, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        parsed_criteria = EXCLUDED.parsed_criteria,
        status = EXCLUDED.status,
        target_count = EXCLUDED.target_count,
        discovered_count = EXCLUDED.discovered_count,
        credits_used = EXCLUDED.credits_used,
        current_target = EXCLUDED.current_target,
        guilds_activity = EXCLUDED.guilds_activity,
        updated_at = NOW()
      RETURNING *;
    `;

    try {
      const res = await db.query(sql, [
        campaign.id,
        campaign.workspace_id,
        campaign.icp_profile_id || null,
        safeName,
        campaign.raw_prompt,
        JSON.stringify(campaign.parsed_criteria || {}),
        campaign.status || 'PENDING',
        campaign.target_count || 10,
        campaign.discovered_count || 0,
        campaign.credit_budget || 50,
        campaign.credits_used || 0,
        campaign.current_target || null,
        JSON.stringify(campaign.guilds_activity || {}),
      ]);

      if (res.rows && res.rows[0]) {
        return res.rows[0];
      }
      throw new Error('Campaign insert returned no rows');
    } catch (err: any) {
      console.error('[CampaignRepo] DB insert error:', err.message);
      throw err;
    }
  }

  public async getCampaign(campaignId: string): Promise<SearchCampaignRecord | null> {
    const sql = `SELECT * FROM search_campaigns WHERE id = $1 LIMIT 1;`;
    try {
      const res = await db.query(sql, [campaignId]);
      if (res.rows && res.rows.length > 0) {
        return res.rows[0];
      }
      if (db.isReady()) return null;
    } catch (err: any) {
      console.warn('[CampaignRepo] DB query error:', err.message);
    }

    return this.fallbackCache.get(campaignId) || null;
  }

  public async updateCampaignProgress(
    campaignId: string,
    updates: Partial<SearchCampaignRecord>
  ): Promise<void> {
    const cached = this.fallbackCache.get(campaignId);
    if (cached) {
      Object.assign(cached, updates, { updated_at: new Date().toISOString() });
    }

    const setClauses: string[] = [];
    const params: any[] = [campaignId];
    let idx = 2;

    if (updates.status !== undefined) {
      setClauses.push(`status = $${idx++}`);
      params.push(updates.status);
    }
    if (updates.discovered_count !== undefined) {
      setClauses.push(`discovered_count = $${idx++}`);
      params.push(updates.discovered_count);
    }
    if (updates.credits_used !== undefined) {
      setClauses.push(`credits_used = $${idx++}`);
      params.push(updates.credits_used);
    }
    if (updates.current_target !== undefined) {
      setClauses.push(`current_target = $${idx++}`);
      params.push(updates.current_target);
    }
    if (updates.error_message !== undefined) {
      setClauses.push(`error_message = $${idx++}`);
      params.push(updates.error_message);
    }
    if (updates.guilds_activity !== undefined) {
      setClauses.push(`guilds_activity = $${idx++}::jsonb`);
      params.push(JSON.stringify(updates.guilds_activity));
    }

    if (setClauses.length === 0) return;

    setClauses.push(`updated_at = NOW()`);
    const sql = `UPDATE search_campaigns SET ${setClauses.join(', ')} WHERE id = $1;`;

    try {
      await db.query(sql, params);
    } catch (err: any) {
      console.warn('[CampaignRepo] Update error:', err.message);
    }
  }

  public async listCampaigns(workspaceId: string = 'default'): Promise<SearchCampaignRecord[]> {
    const sql = `SELECT * FROM search_campaigns WHERE workspace_id = $1 ORDER BY created_at DESC;`;
    try {
      const res = await db.query(sql, [workspaceId]);
      if (db.isReady()) {
        return res.rows || [];
      }
      if (res.rows && res.rows.length > 0) {
        return res.rows;
      }
    } catch (err: any) {
      console.warn('[CampaignRepo] DB query error:', err.message);
    }

    return Array.from(this.fallbackCache.values()).filter((c) => c.workspace_id === workspaceId);
  }
}

export const searchCampaignRepository = new SearchCampaignRepository();
