import { db } from '../connection.js';

export interface TargetAccountRecord {
  id: string;
  workspace_id: string;
  campaign_id?: string;
  portfolio_id?: string;
  domain: string;
  name: string;
  industry?: string;
  employee_count?: number;
  employee_range?: string;
  fit_score: number;
  intent_score: number;
  confidence_score: number;
  priority_score: number;
  scoring_breakdown: Record<string, any>;
  scoring_explanations: string[];
  status: 'DISCOVERED' | 'SAVED' | 'CONTACTED' | 'MONITORED' | 'DISQUALIFIED';
  recommended_angle?: string;
  personalized_outreach?: string;
  research_source?: 'GUILDS_4_AGENT' | 'PROVIDER_ONLY' | 'LEGACY_UNVERIFIED' | string;
  workflow_run_id?: string | null;
  company_summary?: string | null;
  headquarters?: string | null;
  logo_url?: string | null;
  provider_diagnostics?: Record<string, any> | null;
  researched_at?: string | null;
  technographics?: any[];
  job_postings?: any[];
  contacts?: any[];
  evidence?: any[];
  created_at?: string;
  updated_at?: string;
}

export class TargetAccountRepository {
  private fallbackCache: Map<string, TargetAccountRecord> = new Map();

  constructor() {
    // Clean by default: does NOT automatically seed memory cache.
  }

  private async ensureWorkspace(workspaceId: string): Promise<void> {
    try {
      await db.query(
        `INSERT INTO workspaces (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING;`,
        [workspaceId]
      );
    } catch (err: any) {
      console.warn('[TargetAccountRepo] ensureWorkspace failed:', err.message);
    }
  }

  public getDemoAccounts(): TargetAccountRecord[] {
    return Array.from(this.fallbackCache.values());
  }

  public async upsertAccount(account: TargetAccountRecord): Promise<TargetAccountRecord> {
    const key = `${account.workspace_id}:${account.domain.toLowerCase()}`;
    const cleanDomain = account.domain.toLowerCase().trim();
    this.fallbackCache.set(key, { ...account, domain: cleanDomain, updated_at: new Date().toISOString() });
    await this.ensureWorkspace(account.workspace_id);

    const sql = `
      INSERT INTO target_accounts (
        id, workspace_id, campaign_id, portfolio_id, domain, name,
        industry, employee_count, employee_range, fit_score, intent_score,
        confidence_score, priority_score, scoring_breakdown, scoring_explanations,
        status, recommended_angle, personalized_outreach,
        research_source, workflow_run_id, company_summary, headquarters,
        provider_diagnostics, researched_at, logo_url, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
        $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, NOW()
      )
      ON CONFLICT (workspace_id, domain) DO UPDATE SET
        name = EXCLUDED.name,
        campaign_id = COALESCE(EXCLUDED.campaign_id, target_accounts.campaign_id),
        portfolio_id = COALESCE(EXCLUDED.portfolio_id, target_accounts.portfolio_id),
        industry = EXCLUDED.industry,
        employee_count = COALESCE(EXCLUDED.employee_count, target_accounts.employee_count),
        employee_range = COALESCE(EXCLUDED.employee_range, target_accounts.employee_range),
        fit_score = EXCLUDED.fit_score,
        intent_score = EXCLUDED.intent_score,
        confidence_score = EXCLUDED.confidence_score,
        priority_score = EXCLUDED.priority_score,
        scoring_breakdown = EXCLUDED.scoring_breakdown,
        scoring_explanations = EXCLUDED.scoring_explanations,
        status = COALESCE(NULLIF(target_accounts.status, 'DISCOVERED'), EXCLUDED.status),
        recommended_angle = EXCLUDED.recommended_angle,
        personalized_outreach = EXCLUDED.personalized_outreach,
        research_source = COALESCE(EXCLUDED.research_source, target_accounts.research_source),
        workflow_run_id = COALESCE(EXCLUDED.workflow_run_id, target_accounts.workflow_run_id),
        company_summary = COALESCE(EXCLUDED.company_summary, target_accounts.company_summary),
        headquarters = COALESCE(EXCLUDED.headquarters, target_accounts.headquarters),
        provider_diagnostics = COALESCE(EXCLUDED.provider_diagnostics, target_accounts.provider_diagnostics),
        researched_at = COALESCE(EXCLUDED.researched_at, target_accounts.researched_at),
        logo_url = COALESCE(EXCLUDED.logo_url, target_accounts.logo_url),
        updated_at = NOW()
      RETURNING *;
    `;

    try {
      const res = await db.query(sql, [
        account.id,
        account.workspace_id,
        account.campaign_id || null,
        account.portfolio_id || null,
        cleanDomain,
        account.name,
        account.industry || null,
        account.employee_count || null,
        account.employee_range || null,
        account.fit_score || 0,
        account.intent_score || 0,
        account.confidence_score || 0,
        account.priority_score || 0,
        JSON.stringify(account.scoring_breakdown || {}),
        JSON.stringify(account.scoring_explanations || []),
        account.status || 'DISCOVERED',
        account.recommended_angle || null,
        account.personalized_outreach || null,
        account.research_source || 'LEGACY_UNVERIFIED',
        account.workflow_run_id || null,
        account.company_summary || null,
        account.headquarters || null,
        JSON.stringify(account.provider_diagnostics || {}),
        account.researched_at || null,
        account.logo_url || null,
      ]);

      const savedAccount = res.rows[0] || account;
      const targetId = savedAccount.id || account.id;

      // Persist related children
      if (account.technographics && account.technographics.length > 0) {
        await this.saveTechnographics(targetId, account.technographics);
      }
      if (account.job_postings && account.job_postings.length > 0) {
        await this.saveJobPostings(targetId, account.job_postings);
      }
      if (account.contacts && account.contacts.length > 0) {
        await this.saveContacts(targetId, account.contacts);
      }
      if (account.evidence && account.evidence.length > 0) {
        await this.saveEvidence(targetId, account.evidence);
      }

      return savedAccount;
    } catch (err: any) {
      console.error('[TargetAccountRepo] DB persist error:', err.message);
      throw err;
    }
  }

  public async saveTechnographics(accountId: string, techs: any[]) {
    try {
      await db.query(`DELETE FROM technographic_observations WHERE account_id = $1;`, [accountId]);
    } catch {
      // Safe ignore
    }

    for (const t of techs) {
      const id = `tech_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const sql = `
        INSERT INTO technographic_observations (
          id, account_id, category, technology_name, confidence_score,
          detection_method, evidence_snippet
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT DO NOTHING;
      `;
      try {
        await db.query(sql, [
          id,
          accountId,
          t.category || 'General',
          t.name || t.technology_name,
          t.confidence || t.confidence_score || 80,
          t.source || t.detection_method || 'DNS',
          t.evidenceSnippet || t.evidence_snippet || null,
        ]);
      } catch (e: any) {
        console.warn('[TargetAccountRepo] saveTechnographics error:', e.message);
      }
    }
  }

  public async saveJobPostings(accountId: string, jobs: any[]) {
    try {
      await db.query(`DELETE FROM job_postings WHERE account_id = $1;`, [accountId]);
    } catch {
      // Safe ignore
    }

    for (const j of jobs) {
      const id = `job_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const sql = `
        INSERT INTO job_postings (
          id, account_id, ats_platform, title, department, location,
          external_url, matched_pain_keywords, description_snippet, posted_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT DO NOTHING;
      `;
      try {
        await db.query(sql, [
          id,
          accountId,
          j.platform || j.ats_platform || 'SCRAPED',
          j.title,
          j.department || null,
          j.location || null,
          j.url || j.external_url || null,
          JSON.stringify(j.matchedKeywords || j.matched_pain_keywords || []),
          j.descriptionSnippet || j.description_snippet || null,
          j.postedAt || j.posted_at || null,
        ]);
      } catch (e: any) {
        console.warn('[TargetAccountRepo] saveJobPostings error:', e.message);
      }
    }
  }

  public async saveContacts(accountId: string, contacts: any[]) {
    try {
      await db.query(`DELETE FROM account_contacts WHERE account_id = $1;`, [accountId]);
    } catch {
      // Safe ignore
    }

    for (const c of contacts) {
      const id = `cnt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const sql = `
        INSERT INTO account_contacts (
          id, account_id, full_name, title, seniority, email,
          email_status, linkedin_url, source_provider
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT DO NOTHING;
      `;
      try {
        await db.query(sql, [
          id,
          accountId,
          c.fullName || c.name || c.full_name,
          c.title,
          c.seniority || null,
          c.email || c.contactPoints?.[0]?.value || null,
          c.emailStatus || c.email_status || (c.contactPoints?.[0]?.verificationStatus === 'verified' ? 'VERIFIED' : 'UNVERIFIED'),
          c.linkedinUrl || c.linkedin_url || null,
          c.sourceProvider || c.source_provider || (c.contactPoints?.[0]?.source || 'APOLLO'),
        ]);
      } catch (e: any) {
        console.warn('[TargetAccountRepo] saveContacts error:', e.message);
      }
    }
  }

  public async saveEvidence(accountId: string, evidence: any[]) {
    try {
      await db.query(`DELETE FROM evidence_items WHERE account_id = $1;`, [accountId]);
    } catch {
      // Safe ignore
    }

    for (const e of evidence) {
      const id = `evi_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const sql = `
        INSERT INTO evidence_items (
          id, account_id, signal_type, title, summary, source_url, confidence
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT DO NOTHING;
      `;
      try {
        await db.query(sql, [
          id,
          accountId,
          e.type || e.signal_type || 'NEWS',
          e.title,
          e.summary || e.snippet || '',
          e.sourceUrl || e.url || null,
          e.confidence || 0.85,
        ]);
      } catch (e: any) {
        console.warn('[TargetAccountRepo] saveEvidence error:', e.message);
      }
    }
  }

  public async listTargetAccounts(
    workspaceId: string = 'default',
    statusOrOptions?:
      | string
      | {
          status?: string;
          campaignId?: string;
          sort?: 'priority' | 'recent';
          minResearchedAt?: string;
        }
  ): Promise<TargetAccountRecord[]> {
    const opts =
      typeof statusOrOptions === 'string'
        ? { status: statusOrOptions }
        : statusOrOptions || {};

    let sql = `
      SELECT t.*,
        COALESCE((SELECT json_agg(tech.*) FROM technographic_observations tech WHERE tech.account_id = t.id), '[]') as technographics,
        COALESCE((SELECT json_agg(jp.*) FROM job_postings jp WHERE jp.account_id = t.id), '[]') as job_postings,
        COALESCE((SELECT json_agg(cnt.*) FROM account_contacts cnt WHERE cnt.account_id = t.id), '[]') as contacts,
        COALESCE((SELECT json_agg(evi.*) FROM evidence_items evi WHERE evi.account_id = t.id), '[]') as evidence
      FROM target_accounts t
      WHERE t.workspace_id = $1
    `;

    const params: any[] = [workspaceId];
    if (opts.status && opts.status !== 'ALL') {
      params.push(opts.status);
      sql += ` AND t.status = $${params.length}`;
    }
    if (opts.campaignId && opts.minResearchedAt) {
      params.push(opts.campaignId);
      const campIdx = params.length;
      params.push(opts.minResearchedAt);
      const dateIdx = params.length;
      sql += ` AND (t.campaign_id = $${campIdx} OR COALESCE(t.researched_at, t.updated_at, t.created_at) >= $${dateIdx}::timestamptz)`;
    } else if (opts.campaignId) {
      params.push(opts.campaignId);
      sql += ` AND t.campaign_id = $${params.length}`;
    } else if (opts.minResearchedAt) {
      params.push(opts.minResearchedAt);
      sql += ` AND COALESCE(t.researched_at, t.updated_at, t.created_at) >= $${params.length}::timestamptz`;
    }

    sql +=
      opts.sort === 'recent'
        ? ` ORDER BY COALESCE(t.researched_at, t.updated_at, t.created_at) DESC, t.priority_score DESC;`
        : ` ORDER BY t.priority_score DESC, COALESCE(t.researched_at, t.updated_at, t.created_at) DESC;`;

    try {
      const res = await db.query(sql, params);
      return res.rows || [];
    } catch (err: any) {
      console.warn('[TargetAccountRepo] DB query error:', err.message);
      throw err;
    }
  }

  public async clearAllAccounts(workspaceId: string = 'default'): Promise<number> {
    try {
      await db.query(
        `DELETE FROM technographic_observations WHERE account_id IN (SELECT id FROM target_accounts WHERE workspace_id = $1);`,
        [workspaceId]
      );
      await db.query(
        `DELETE FROM job_postings WHERE account_id IN (SELECT id FROM target_accounts WHERE workspace_id = $1);`,
        [workspaceId]
      );
      await db.query(
        `DELETE FROM account_contacts WHERE account_id IN (SELECT id FROM target_accounts WHERE workspace_id = $1);`,
        [workspaceId]
      );
      await db.query(
        `DELETE FROM evidence_items WHERE account_id IN (SELECT id FROM target_accounts WHERE workspace_id = $1);`,
        [workspaceId]
      );
      const res = await db.query(`DELETE FROM target_accounts WHERE workspace_id = $1;`, [workspaceId]);
      this.fallbackCache.clear();
      return res.rowCount || 0;
    } catch (err: any) {
      console.error('[TargetAccountRepo] Clear all error:', err.message);
      throw err;
    }
  }

  public async updateAccountStatus(
    accountId: string,
    status: TargetAccountRecord['status'],
    workspaceId?: string
  ): Promise<boolean> {
    try {
      const res = workspaceId
        ? await db.query(
            `UPDATE target_accounts SET status = $1, updated_at = NOW() WHERE id = $2 AND workspace_id = $3;`,
            [status, accountId, workspaceId]
          )
        : await db.query(`UPDATE target_accounts SET status = $1, updated_at = NOW() WHERE id = $2;`, [
            status,
            accountId,
          ]);
      return (res.rowCount ?? 1) > 0;
    } catch (err: any) {
      console.warn('[TargetAccountRepo] Status update error:', err.message);
      for (const a of this.fallbackCache.values()) {
        if (a.id === accountId && (!workspaceId || a.workspace_id === workspaceId)) {
          a.status = status;
          return true;
        }
      }
      return false;
    }
  }

  public async getAccountById(id: string): Promise<TargetAccountRecord | null> {
    const sql = `
      SELECT t.*,
        COALESCE((SELECT json_agg(tech.*) FROM technographic_observations tech WHERE tech.account_id = t.id), '[]') as technographics,
        COALESCE((SELECT json_agg(jp.*) FROM job_postings jp WHERE jp.account_id = t.id), '[]') as job_postings,
        COALESCE((SELECT json_agg(cnt.*) FROM account_contacts cnt WHERE cnt.account_id = t.id), '[]') as contacts,
        COALESCE((SELECT json_agg(evi.*) FROM evidence_items evi WHERE evi.account_id = t.id), '[]') as evidence
      FROM target_accounts t
      WHERE t.id = $1;
    `;

    try {
      const res = await db.query(sql, [id]);
      if (res.rows && res.rows[0]) {
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[TargetAccountRepo] Get by ID error:', err.message);
    }

    for (const a of this.fallbackCache.values()) {
      if (a.id === id) return a;
    }
    return null;
  }

  public async getAccountByDomain(
    domain: string,
    workspaceId: string = 'default'
  ): Promise<TargetAccountRecord | null> {
    const cleanDomain = domain.toLowerCase().trim();
    const sql = `
      SELECT t.*,
        COALESCE((SELECT json_agg(tech.*) FROM technographic_observations tech WHERE tech.account_id = t.id), '[]') as technographics,
        COALESCE((SELECT json_agg(jp.*) FROM job_postings jp WHERE jp.account_id = t.id), '[]') as job_postings,
        COALESCE((SELECT json_agg(cnt.*) FROM account_contacts cnt WHERE cnt.account_id = t.id), '[]') as contacts,
        COALESCE((SELECT json_agg(evi.*) FROM evidence_items evi WHERE evi.account_id = t.id), '[]') as evidence
      FROM target_accounts t
      WHERE t.workspace_id = $1 AND t.domain = $2
      LIMIT 1;
    `;

    try {
      const res = await db.query(sql, [workspaceId, cleanDomain]);
      if (res.rows && res.rows[0]) {
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[TargetAccountRepo] Get by domain error:', err.message);
    }

    return this.fallbackCache.get(`${workspaceId}:${cleanDomain}`) || null;
  }
}

export const targetAccountRepository = new TargetAccountRepository();
