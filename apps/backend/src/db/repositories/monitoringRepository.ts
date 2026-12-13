import { db } from '../connection.js';

export interface MonitoringScheduleRecord {
  id: string;
  workspace_id: string;
  account_id: string;
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  last_run_at?: string;
  next_run_at?: string;
  alert_on_new_jobs: boolean;
  alert_on_tech_change: boolean;
  is_active: boolean;
  notes?: string;
  account_name?: string;
  domain?: string;
  created_at?: string;
  updated_at?: string;
}

export class MonitoringRepository {
  private fallbackCache: Map<string, MonitoringScheduleRecord> = new Map();

  private getFrequencyDays(frequency?: 'DAILY' | 'WEEKLY' | 'MONTHLY'): number {
    if (frequency === 'DAILY') return 1;
    if (frequency === 'MONTHLY') return 30;
    return 7;
  }

  public async upsertSchedule(schedule: MonitoringScheduleRecord): Promise<MonitoringScheduleRecord> {
    this.fallbackCache.set(schedule.id, { ...schedule, updated_at: new Date().toISOString() });
    const intervalDays = this.getFrequencyDays(schedule.frequency);

    const sql = `
      INSERT INTO monitoring_schedules (
        id, workspace_id, account_id, frequency, alert_on_new_jobs,
        alert_on_tech_change, is_active, notes, next_run_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, NOW() + ($9::int * INTERVAL '1 day'), NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        frequency = EXCLUDED.frequency,
        alert_on_new_jobs = EXCLUDED.alert_on_new_jobs,
        alert_on_tech_change = EXCLUDED.alert_on_tech_change,
        is_active = EXCLUDED.is_active,
        notes = EXCLUDED.notes,
        next_run_at = NOW() + ($9::int * INTERVAL '1 day'),
        updated_at = NOW()
      RETURNING *;
    `;

    try {
      const res = await db.query(sql, [
        schedule.id,
        schedule.workspace_id,
        schedule.account_id,
        schedule.frequency || 'WEEKLY',
        schedule.alert_on_new_jobs ?? true,
        schedule.alert_on_tech_change ?? true,
        schedule.is_active ?? true,
        schedule.notes || null,
        intervalDays,
      ]);

      if (res.rows && res.rows[0]) {
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[MonitoringRepo] DB error, using fallback:', err.message);
    }

    return this.fallbackCache.get(schedule.id)!;
  }

  public async listSchedules(workspaceId: string = 'default'): Promise<MonitoringScheduleRecord[]> {
    const sql = `
      SELECT m.*, t.name as account_name, t.domain
      FROM monitoring_schedules m
      JOIN target_accounts t ON t.id = m.account_id
      WHERE m.workspace_id = $1
      ORDER BY m.created_at DESC;
    `;

    try {
      const res = await db.query(sql, [workspaceId]);
      if (res.rows && res.rows.length > 0) {
        return res.rows;
      }
    } catch (err: any) {
      console.warn('[MonitoringRepo] DB query error:', err.message);
    }

    return Array.from(this.fallbackCache.values()).filter((m) => m.workspace_id === workspaceId);
  }

  public async getDueSchedules(workspaceId?: string): Promise<MonitoringScheduleRecord[]> {
    const cleanWs = workspaceId?.trim();
    const sql = cleanWs
      ? `
      SELECT m.*, t.name as account_name, t.domain
      FROM monitoring_schedules m
      JOIN target_accounts t ON t.id = m.account_id
      WHERE m.is_active = TRUE AND m.workspace_id = $1 AND (m.next_run_at IS NULL OR m.next_run_at <= NOW())
      ORDER BY m.next_run_at ASC;
    `
      : `
      SELECT m.*, t.name as account_name, t.domain
      FROM monitoring_schedules m
      JOIN target_accounts t ON t.id = m.account_id
      WHERE m.is_active = TRUE AND (m.next_run_at IS NULL OR m.next_run_at <= NOW())
      ORDER BY m.next_run_at ASC;
    `;

    try {
      const res = await db.query(sql, cleanWs ? [cleanWs] : []);
      if (res.rows && res.rows.length > 0) {
        return res.rows;
      }
    } catch (err: any) {
      console.warn('[MonitoringRepo] DB due query error:', err.message);
    }

    return Array.from(this.fallbackCache.values()).filter(
      (m) => m.is_active && (!cleanWs || m.workspace_id === cleanWs)
    );
  }

  public async recordScheduleRun(scheduleId: string, frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY'): Promise<void> {
    const intervalDays = this.getFrequencyDays(frequency);
    const sql = `
      UPDATE monitoring_schedules
      SET last_run_at = NOW(),
          next_run_at = NOW() + ($2::int * INTERVAL '1 day'),
          updated_at = NOW()
      WHERE id = $1;
    `;

    try {
      await db.query(sql, [scheduleId, intervalDays]);
    } catch (err: any) {
      console.warn('[MonitoringRepo] DB record run error:', err.message);
    }

    const cached = this.fallbackCache.get(scheduleId);
    if (cached) {
      cached.last_run_at = new Date().toISOString();
      this.fallbackCache.set(scheduleId, cached);
    }
  }
}

export const monitoringRepository = new MonitoringRepository();
