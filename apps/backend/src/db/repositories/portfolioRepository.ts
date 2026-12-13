import { db } from '../connection.js';

export interface CompanyPortfolioRecord {
  id: string;
  workspace_id: string;
  portfolio_type: 'USER_COMPANY' | 'TARGET_PROSPECT';
  domain: string;
  name: string;
  description?: string;
  industry?: string;
  employee_count?: number;
  employee_range?: string;
  country?: string;
  city?: string;
  website_url?: string;
  logo_url?: string;
  products_summary?: any[];
  value_propositions?: any[];
  customer_pains_solved?: any[];
  target_market?: Record<string, any>;
  verified_facts?: any[];
  status?: string;
  created_at?: string;
  updated_at?: string;
}

export class PortfolioRepository {
  private fallbackCache: Map<string, CompanyPortfolioRecord> = new Map();

  private async ensureWorkspace(workspaceId: string): Promise<void> {
    try {
      await db.query(
        `INSERT INTO workspaces (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING;`,
        [workspaceId]
      );
    } catch (err: any) {
      console.warn('[PortfolioRepo] ensureWorkspace failed:', err.message);
    }
  }

  public async upsertPortfolio(portfolio: CompanyPortfolioRecord): Promise<CompanyPortfolioRecord> {
    const key = `${portfolio.workspace_id}:${portfolio.domain}:${portfolio.portfolio_type}`;
    this.fallbackCache.set(key, { ...portfolio, updated_at: new Date().toISOString() });
    await this.ensureWorkspace(portfolio.workspace_id);

    const sql = `
      INSERT INTO company_portfolios (
        id, workspace_id, portfolio_type, domain, name, description, industry,
        employee_count, employee_range, country, city, website_url, logo_url,
        products_summary, value_propositions, customer_pains_solved, target_market,
        verified_facts, status, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
        $14, $15, $16, $17, $18, $19, NOW()
      )
      ON CONFLICT (workspace_id, domain, portfolio_type) DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        industry = EXCLUDED.industry,
        employee_count = EXCLUDED.employee_count,
        employee_range = EXCLUDED.employee_range,
        country = EXCLUDED.country,
        city = EXCLUDED.city,
        website_url = EXCLUDED.website_url,
        logo_url = EXCLUDED.logo_url,
        products_summary = EXCLUDED.products_summary,
        value_propositions = EXCLUDED.value_propositions,
        customer_pains_solved = EXCLUDED.customer_pains_solved,
        target_market = EXCLUDED.target_market,
        verified_facts = EXCLUDED.verified_facts,
        status = EXCLUDED.status,
        updated_at = NOW()
      RETURNING *;
    `;

    try {
      const res = await db.query(sql, [
        portfolio.id,
        portfolio.workspace_id,
        portfolio.portfolio_type,
        portfolio.domain.toLowerCase(),
        portfolio.name,
        portfolio.description || null,
        portfolio.industry || null,
        portfolio.employee_count || null,
        portfolio.employee_range || null,
        portfolio.country || null,
        portfolio.city || null,
        portfolio.website_url || null,
        portfolio.logo_url || null,
        JSON.stringify(portfolio.products_summary || []),
        JSON.stringify(portfolio.value_propositions || []),
        JSON.stringify(portfolio.customer_pains_solved || []),
        JSON.stringify(portfolio.target_market || {}),
        JSON.stringify(portfolio.verified_facts || []),
        portfolio.status || 'ACTIVE',
      ]);

      if (res.rows && res.rows[0]) {
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[PortfolioRepo] DB error, using memory fallback:', err.message);
    }

    return this.fallbackCache.get(key)!;
  }

  public async getUserCompany(workspaceId: string = 'default'): Promise<CompanyPortfolioRecord | null> {
    const sql = `
      SELECT * FROM company_portfolios
      WHERE workspace_id = $1 AND portfolio_type = 'USER_COMPANY'
      ORDER BY updated_at DESC
      LIMIT 1;
    `;

    try {
      const res = await db.query(sql, [workspaceId]);
      if (res.rows && res.rows.length > 0) {
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[PortfolioRepo] DB query error:', err.message);
    }

    // Fallback check
    for (const item of this.fallbackCache.values()) {
      if (item.workspace_id === workspaceId && item.portfolio_type === 'USER_COMPANY') {
        return item;
      }
    }

    return null;
  }

  public async getByDomain(
    domain: string,
    portfolioType: 'USER_COMPANY' | 'TARGET_PROSPECT' = 'TARGET_PROSPECT',
    workspaceId: string = 'default'
  ): Promise<CompanyPortfolioRecord | null> {
    const cleanDomain = domain.toLowerCase().trim();
    const sql = `
      SELECT * FROM company_portfolios
      WHERE workspace_id = $1 AND domain = $2 AND portfolio_type = $3
      LIMIT 1;
    `;

    try {
      const res = await db.query(sql, [workspaceId, cleanDomain, portfolioType]);
      if (res.rows && res.rows.length > 0) {
        return res.rows[0];
      }
    } catch (err: any) {
      console.warn('[PortfolioRepo] DB query error:', err.message);
    }

    const key = `${workspaceId}:${cleanDomain}:${portfolioType}`;
    return this.fallbackCache.get(key) || null;
  }

  public async deleteUserCompany(workspaceId: string = 'default'): Promise<boolean> {
    const sql = `
      DELETE FROM company_portfolios
      WHERE workspace_id = $1 AND portfolio_type = 'USER_COMPANY';
    `;
    try {
      await db.query(sql, [workspaceId]);
    } catch (err: any) {
      console.warn('[PortfolioRepo] DB delete error:', err.message);
    }
    for (const [key, item] of this.fallbackCache.entries()) {
      if (item.workspace_id === workspaceId && item.portfolio_type === 'USER_COMPANY') {
        this.fallbackCache.delete(key);
      }
    }
    return true;
  }
}

export const portfolioRepository = new PortfolioRepository();
