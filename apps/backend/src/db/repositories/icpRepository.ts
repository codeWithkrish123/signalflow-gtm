import { db } from '../connection.js';

export type IcpApprovalStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';

export interface IcpProfileRecord {
  id: string;
  workspace_id: string;
  name: string;
  version: number;
  is_active: boolean;
  status?: IcpApprovalStatus;
  approved_at?: string | null;
  approved_by?: string | null;
  rejection_reason?: string | null;
  source_portfolio_id?: string | null;
  workflow_run_id?: string | null;
  service_offering: string;
  target_industries: string[];
  target_employee_ranges: string[];
  target_roles: string[];
  required_technologies: string[];
  negative_technologies: string[];
  buying_triggers: string[];
  disqualification_rules: string[];
  assumptions?: string[];
  geography?: string[];
  pain_points?: string[];
  weight_fit: number;
  weight_intent: number;
  created_at?: string;
  updated_at?: string;
}

export class IcpRepository {
  private fallbackCache: Map<string, IcpProfileRecord> = new Map();

  private async ensureWorkspace(workspaceId: string) {
    try {
      await db.query(
        `INSERT INTO workspaces (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING;`,
        [workspaceId]
      );
    } catch (err: any) {
      console.warn('[IcpRepo] ensureWorkspace failed:', err.message);
    }
  }

  public async getNextVersion(workspaceId: string = 'default'): Promise<number> {
    if (db.isReady()) {
      try {
        const res = await db.query(
          `SELECT COALESCE(MAX(version), 0) as max_version FROM icp_profiles WHERE workspace_id = $1;`,
          [workspaceId]
        );
        const maxVal = Number(res.rows?.[0]?.max_version ?? 0);
        if (!Number.isNaN(maxVal)) return maxVal + 1;
      } catch (err: any) {
        console.warn('[IcpRepo] getNextVersion DB query error:', err.message);
      }
    }
    const localVersions = Array.from(this.fallbackCache.values())
      .filter((i) => i.workspace_id === workspaceId)
      .map((i) => i.version || 0);
    return (localVersions.length > 0 ? Math.max(...localVersions) : 0) + 1;
  }

  public async saveIcpProfile(profile: IcpProfileRecord): Promise<IcpProfileRecord> {
    const status: IcpApprovalStatus =
      profile.status || (profile.is_active ? 'APPROVED' : 'PENDING_APPROVAL');
    const isActive = status === 'APPROVED' ? profile.is_active : false;
    const normalized: IcpProfileRecord = {
      ...profile,
      status,
      is_active: isActive,
      assumptions: profile.assumptions || [],
      geography: profile.geography || [],
      pain_points: profile.pain_points || [],
      updated_at: new Date().toISOString(),
    };

    if (isActive) {
      for (const [id, existing] of this.fallbackCache.entries()) {
        if (existing.workspace_id === profile.workspace_id && id !== profile.id && existing.is_active) {
          this.fallbackCache.set(id, { ...existing, is_active: false });
        }
      }
    }
    this.fallbackCache.set(profile.id, normalized);

    await this.ensureWorkspace(profile.workspace_id);

    // Only deactivate prior active profiles when the incoming ICP is active & approved
    if (isActive) {
      try {
        await db.query(
          `UPDATE icp_profiles SET is_active = FALSE WHERE workspace_id = $1 AND id != $2;`,
          [profile.workspace_id, profile.id]
        );
      } catch (err: any) {
        console.warn('[IcpRepo] Could not deactivate older profiles in DB:', err.message);
      }
    }

    const sql = `
      INSERT INTO icp_profiles (
        id, workspace_id, name, version, is_active, status, approved_at, approved_by,
        rejection_reason, source_portfolio_id, workflow_run_id,
        service_offering, target_industries, target_employee_ranges, target_roles,
        required_technologies, negative_technologies, buying_triggers,
        disqualification_rules, assumptions, geography, pain_points,
        weight_fit, weight_intent, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11,
        $12, $13, $14, $15,
        $16, $17, $18,
        $19, $20, $21, $22,
        $23, $24, NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        version = EXCLUDED.version,
        is_active = EXCLUDED.is_active,
        status = EXCLUDED.status,
        approved_at = COALESCE(EXCLUDED.approved_at, icp_profiles.approved_at),
        approved_by = COALESCE(EXCLUDED.approved_by, icp_profiles.approved_by),
        rejection_reason = EXCLUDED.rejection_reason,
        source_portfolio_id = COALESCE(EXCLUDED.source_portfolio_id, icp_profiles.source_portfolio_id),
        workflow_run_id = COALESCE(EXCLUDED.workflow_run_id, icp_profiles.workflow_run_id),
        service_offering = EXCLUDED.service_offering,
        target_industries = EXCLUDED.target_industries,
        target_employee_ranges = EXCLUDED.target_employee_ranges,
        target_roles = EXCLUDED.target_roles,
        required_technologies = EXCLUDED.required_technologies,
        negative_technologies = EXCLUDED.negative_technologies,
        buying_triggers = EXCLUDED.buying_triggers,
        disqualification_rules = EXCLUDED.disqualification_rules,
        assumptions = EXCLUDED.assumptions,
        geography = EXCLUDED.geography,
        pain_points = EXCLUDED.pain_points,
        weight_fit = EXCLUDED.weight_fit,
        weight_intent = EXCLUDED.weight_intent,
        updated_at = NOW()
      RETURNING *;
    `;

    try {
      const res = await db.query(sql, [
        normalized.id,
        normalized.workspace_id,
        normalized.name,
        normalized.version,
        normalized.is_active,
        normalized.status,
        normalized.approved_at || (status === 'APPROVED' && isActive ? new Date().toISOString() : null),
        normalized.approved_by || (status === 'APPROVED' && isActive ? 'system' : null),
        normalized.rejection_reason || null,
        normalized.source_portfolio_id || null,
        normalized.workflow_run_id || null,
        normalized.service_offering,
        JSON.stringify(normalized.target_industries || []),
        JSON.stringify(normalized.target_employee_ranges || []),
        JSON.stringify(normalized.target_roles || []),
        JSON.stringify(normalized.required_technologies || []),
        JSON.stringify(normalized.negative_technologies || []),
        JSON.stringify(normalized.buying_triggers || []),
        JSON.stringify(normalized.disqualification_rules || []),
        JSON.stringify(normalized.assumptions || []),
        JSON.stringify(normalized.geography || []),
        JSON.stringify(normalized.pain_points || []),
        normalized.weight_fit,
        normalized.weight_intent,
      ]);

      if (res.rows && res.rows[0]) {
        this.fallbackCache.set(res.rows[0].id, res.rows[0]);
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[IcpRepo] DB insert error, using fallback:', err.message);
    }

    return this.fallbackCache.get(profile.id)!;
  }

  public async getIcpById(id: string, workspaceId: string = 'default'): Promise<IcpProfileRecord | null> {
    try {
      const res = await db.query(
        `SELECT * FROM icp_profiles WHERE id = $1 AND workspace_id = $2 LIMIT 1;`,
        [id, workspaceId]
      );
      if (res.rows && res.rows[0]) {
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[IcpRepo] getIcpById DB error:', err.message);
    }
    const cached = this.fallbackCache.get(id);
    return cached && cached.workspace_id === workspaceId ? cached : null;
  }

  public async approveIcp(
    id: string,
    workspaceId: string = 'default',
    approvedBy: string = 'operator'
  ): Promise<IcpProfileRecord | null> {
    const existing = await this.getIcpById(id, workspaceId);
    if (!existing) return null;

    const nowIso = new Date().toISOString();
    for (const [key, item] of this.fallbackCache.entries()) {
      if (item.workspace_id === workspaceId) {
        if (key === id) {
          this.fallbackCache.set(key, {
            ...item,
            is_active: true,
            status: 'APPROVED',
            approved_at: nowIso,
            approved_by: approvedBy,
            rejection_reason: null,
            updated_at: nowIso,
          });
        } else if (item.is_active) {
          this.fallbackCache.set(key, { ...item, is_active: false });
        }
      }
    }

    try {
      await db.query(
        `UPDATE icp_profiles SET is_active = FALSE WHERE workspace_id = $1 AND id != $2;`,
        [workspaceId, id]
      );
      const res = await db.query(
        `UPDATE icp_profiles
         SET is_active = TRUE,
             status = 'APPROVED',
             approved_at = NOW(),
             approved_by = $3,
             rejection_reason = NULL,
             updated_at = NOW()
         WHERE id = $1 AND workspace_id = $2
         RETURNING *;`,
        [id, workspaceId, approvedBy]
      );
      if (res.rows && res.rows[0]) {
        this.fallbackCache.set(res.rows[0].id, res.rows[0]);
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[IcpRepo] approveIcp DB error:', err.message);
    }

    return this.fallbackCache.get(id) || null;
  }

  public async rejectIcp(
    id: string,
    workspaceId: string = 'default',
    reason: string = 'Rejected during operator review'
  ): Promise<IcpProfileRecord | null> {
    const existing = await this.getIcpById(id, workspaceId);
    if (!existing) return null;

    const nowIso = new Date().toISOString();
    const cached = this.fallbackCache.get(id);
    if (cached && cached.workspace_id === workspaceId) {
      this.fallbackCache.set(id, {
        ...cached,
        is_active: false,
        status: 'REJECTED',
        rejection_reason: reason,
        updated_at: nowIso,
      });
    }

    try {
      const res = await db.query(
        `UPDATE icp_profiles
         SET is_active = FALSE,
             status = 'REJECTED',
             rejection_reason = $3,
             updated_at = NOW()
         WHERE id = $1 AND workspace_id = $2
         RETURNING *;`,
        [id, workspaceId, reason]
      );
      if (res.rows && res.rows[0]) {
        this.fallbackCache.set(res.rows[0].id, res.rows[0]);
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[IcpRepo] rejectIcp DB error:', err.message);
    }

    return this.fallbackCache.get(id) || null;
  }

  public async getActiveIcp(workspaceId: string = 'default'): Promise<IcpProfileRecord | null> {
    const sql = `
      SELECT * FROM icp_profiles
      WHERE workspace_id = $1 AND is_active = TRUE AND COALESCE(status, 'APPROVED') != 'REJECTED'
      ORDER BY version DESC, created_at DESC
      LIMIT 1;
    `;

    try {
      const res = await db.query(sql, [workspaceId]);
      if (res.rows && res.rows.length > 0) {
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[IcpRepo] DB query error:', err.message);
    }

    for (const item of this.fallbackCache.values()) {
      if (item.workspace_id === workspaceId && item.is_active && item.status !== 'REJECTED') {
        return item;
      }
    }

    return null;
  }

  public async listIcpVersions(workspaceId: string = 'default'): Promise<IcpProfileRecord[]> {
    const sql = `
      SELECT * FROM icp_profiles
      WHERE workspace_id = $1
      ORDER BY version DESC, created_at DESC;
    `;

    try {
      const res = await db.query(sql, [workspaceId]);
      if (res.rows && res.rows.length > 0) {
        return res.rows;
      }
    } catch (err: any) {
      console.warn('[IcpRepo] DB query error:', err.message);
    }

    return Array.from(this.fallbackCache.values())
      .filter((i) => i.workspace_id === workspaceId)
      .sort((a, b) => (b.version || 0) - (a.version || 0));
  }

  public async deleteWorkspaceIcps(workspaceId: string = 'default'): Promise<boolean> {
    const sql = `DELETE FROM icp_profiles WHERE workspace_id = $1;`;
    try {
      await db.query(sql, [workspaceId]);
    } catch (err: any) {
      console.warn('[IcpRepo] DB delete error:', err.message);
    }
    for (const [id, item] of this.fallbackCache.entries()) {
      if (item.workspace_id === workspaceId) {
        this.fallbackCache.delete(id);
      }
    }
    return true;
  }
}

export const icpRepository = new IcpRepository();
