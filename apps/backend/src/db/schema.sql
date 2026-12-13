-- ==============================================================================
-- SignalFlow GTM Master Database Schema
-- Production Relational Schema for PostgreSQL 14+
-- ==============================================================================

-- Enable UUID extension if not already available
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Workspaces
CREATE TABLE IF NOT EXISTS workspaces (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Insert default workspace if missing
INSERT INTO workspaces (id, name)
VALUES ('default', 'Default GTM Workspace')
ON CONFLICT (id) DO NOTHING;

-- 2. Company Portfolios (Supports Portfolio A: USER_COMPANY & Portfolio B: TARGET_PROSPECT)
CREATE TABLE IF NOT EXISTS company_portfolios (
    id VARCHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(64) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    portfolio_type VARCHAR(50) NOT NULL, -- 'USER_COMPANY' or 'TARGET_PROSPECT'
    domain VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    industry VARCHAR(100),
    employee_count INTEGER,
    employee_range VARCHAR(50),
    country VARCHAR(100),
    city VARCHAR(100),
    website_url TEXT,
    logo_url TEXT,
    products_summary JSONB DEFAULT '[]'::jsonb,
    value_propositions JSONB DEFAULT '[]'::jsonb,
    customer_pains_solved JSONB DEFAULT '[]'::jsonb,
    target_market JSONB DEFAULT '{}'::jsonb,
    verified_facts JSONB DEFAULT '[]'::jsonb,
    status VARCHAR(50) DEFAULT 'ACTIVE', -- 'DRAFT', 'ACTIVE', 'ARCHIVED'
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_workspace_domain_type UNIQUE(workspace_id, domain, portfolio_type)
);

CREATE INDEX IF NOT EXISTS idx_portfolios_domain ON company_portfolios(domain);
CREATE INDEX IF NOT EXISTS idx_portfolios_type ON company_portfolios(portfolio_type);

-- 3. ICP Profiles & Version History
CREATE TABLE IF NOT EXISTS icp_profiles (
    id VARCHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(64) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    version INTEGER DEFAULT 1,
    is_active BOOLEAN DEFAULT TRUE,
    service_offering TEXT NOT NULL,
    target_industries JSONB DEFAULT '[]'::jsonb,
    target_employee_ranges JSONB DEFAULT '[]'::jsonb,
    target_roles JSONB DEFAULT '[]'::jsonb,
    required_technologies JSONB DEFAULT '[]'::jsonb,
    negative_technologies JSONB DEFAULT '[]'::jsonb,
    buying_triggers JSONB DEFAULT '[]'::jsonb,
    disqualification_rules JSONB DEFAULT '[]'::jsonb,
    weight_fit NUMERIC(3,2) DEFAULT 0.40,
    weight_intent NUMERIC(3,2) DEFAULT 0.60,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_icp_workspace_active ON icp_profiles(workspace_id, is_active);

-- 4. Search Campaigns & Natural Language Query Criteria
CREATE TABLE IF NOT EXISTS search_campaigns (
    id VARCHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(64) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    icp_profile_id VARCHAR(64) REFERENCES icp_profiles(id) ON DELETE SET NULL,
    name VARCHAR(255) NOT NULL,
    raw_prompt TEXT NOT NULL,
    parsed_criteria JSONB NOT NULL,
    status VARCHAR(50) DEFAULT 'PENDING', -- 'PENDING', 'APPROVED', 'RUNNING', 'COMPLETED', 'FAILED'
    target_count INTEGER DEFAULT 10,
    discovered_count INTEGER DEFAULT 0,
    credit_budget INTEGER DEFAULT 50,
    credits_used INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_campaigns_workspace ON search_campaigns(workspace_id);

-- 5. Target Accounts (Portfolio B Candidates & Discovered Leads)
CREATE TABLE IF NOT EXISTS target_accounts (
    id VARCHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(64) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    campaign_id VARCHAR(64) REFERENCES search_campaigns(id) ON DELETE SET NULL,
    portfolio_id VARCHAR(64) REFERENCES company_portfolios(id) ON DELETE SET NULL,
    domain VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    industry VARCHAR(100),
    employee_count INTEGER,
    employee_range VARCHAR(50),
    fit_score INTEGER DEFAULT 0,
    intent_score INTEGER DEFAULT 0,
    confidence_score INTEGER DEFAULT 0,
    priority_score INTEGER DEFAULT 0,
    scoring_breakdown JSONB DEFAULT '{}'::jsonb,
    scoring_explanations JSONB DEFAULT '[]'::jsonb,
    status VARCHAR(50) DEFAULT 'DISCOVERED', -- 'DISCOVERED', 'SAVED', 'CONTACTED', 'MONITORED', 'DISQUALIFIED'
    recommended_angle TEXT,
    personalized_outreach TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_target_workspace_domain UNIQUE(workspace_id, domain)
);

CREATE INDEX IF NOT EXISTS idx_targets_domain ON target_accounts(domain);
CREATE INDEX IF NOT EXISTS idx_targets_priority ON target_accounts(priority_score DESC);
CREATE INDEX IF NOT EXISTS idx_targets_status ON target_accounts(status);

-- 6. Observed Technographics
CREATE TABLE IF NOT EXISTS technographic_observations (
    id VARCHAR(64) PRIMARY KEY,
    account_id VARCHAR(64) NOT NULL REFERENCES target_accounts(id) ON DELETE CASCADE,
    category VARCHAR(100) NOT NULL,
    technology_name VARCHAR(100) NOT NULL,
    confidence_score INTEGER DEFAULT 80,
    detection_method VARCHAR(100) NOT NULL, -- 'DNS', 'HTTP_HEADER', 'JOB_DESCRIPTION', 'HTML_TAG'
    evidence_snippet TEXT,
    detected_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tech_account ON technographic_observations(account_id);
CREATE INDEX IF NOT EXISTS idx_tech_name ON technographic_observations(technology_name);

-- 7. Job Postings & ATS Hiring Signals ($0 Cost Public ATS)
CREATE TABLE IF NOT EXISTS job_postings (
    id VARCHAR(64) PRIMARY KEY,
    account_id VARCHAR(64) NOT NULL REFERENCES target_accounts(id) ON DELETE CASCADE,
    ats_platform VARCHAR(50) NOT NULL, -- 'GREENHOUSE', 'LEVER', 'ASHBY', 'WORKABLE', 'SCRAPED'
    title VARCHAR(255) NOT NULL,
    department VARCHAR(100),
    location VARCHAR(150),
    external_url TEXT,
    matched_pain_keywords JSONB DEFAULT '[]'::jsonb,
    description_snippet TEXT,
    posted_at TIMESTAMPTZ,
    detected_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_account ON job_postings(account_id);

-- 8. Discovered Decision-Makers & Contacts
CREATE TABLE IF NOT EXISTS account_contacts (
    id VARCHAR(64) PRIMARY KEY,
    account_id VARCHAR(64) NOT NULL REFERENCES target_accounts(id) ON DELETE CASCADE,
    full_name VARCHAR(255) NOT NULL,
    title VARCHAR(255) NOT NULL,
    seniority VARCHAR(50),
    email VARCHAR(255),
    email_status VARCHAR(50) DEFAULT 'UNVERIFIED', -- 'VERIFIED', 'GUESS', 'UNAVAILABLE'
    linkedin_url TEXT,
    source_provider VARCHAR(50), -- 'APOLLO', 'HUNTER', 'MANUAL'
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contacts_account ON account_contacts(account_id);

-- 9. Evidence Items & Audit Provenance
CREATE TABLE IF NOT EXISTS evidence_items (
    id VARCHAR(64) PRIMARY KEY,
    account_id VARCHAR(64) NOT NULL REFERENCES target_accounts(id) ON DELETE CASCADE,
    signal_type VARCHAR(100) NOT NULL, -- 'NEWS', 'HIRING', 'TECHNOLOGY', 'FUNDING', 'EXPANSION'
    title VARCHAR(255) NOT NULL,
    summary TEXT NOT NULL,
    source_url TEXT,
    confidence NUMERIC(3,2) DEFAULT 0.85,
    discovered_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evidence_account ON evidence_items(account_id);

-- 10. Scheduled Monitoring Workflows & Alerts
CREATE TABLE IF NOT EXISTS monitoring_schedules (
    id VARCHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(64) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    account_id VARCHAR(64) NOT NULL REFERENCES target_accounts(id) ON DELETE CASCADE,
    frequency VARCHAR(50) DEFAULT 'WEEKLY', -- 'DAILY', 'WEEKLY', 'MONTHLY'
    last_run_at TIMESTAMPTZ,
    next_run_at TIMESTAMPTZ,
    alert_on_new_jobs BOOLEAN DEFAULT TRUE,
    alert_on_tech_change BOOLEAN DEFAULT TRUE,
    is_active BOOLEAN DEFAULT TRUE,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_monitoring_workspace ON monitoring_schedules(workspace_id);
CREATE INDEX IF NOT EXISTS idx_monitoring_account ON monitoring_schedules(account_id);

-- 11. Additive ICP Approval & Provenance Columns (non-destructive)
ALTER TABLE icp_profiles ADD COLUMN IF NOT EXISTS status VARCHAR(32) DEFAULT 'APPROVED';
ALTER TABLE icp_profiles ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE icp_profiles ADD COLUMN IF NOT EXISTS approved_by VARCHAR(128);
ALTER TABLE icp_profiles ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE icp_profiles ADD COLUMN IF NOT EXISTS source_portfolio_id VARCHAR(64);
ALTER TABLE icp_profiles ADD COLUMN IF NOT EXISTS workflow_run_id VARCHAR(64);
ALTER TABLE icp_profiles ADD COLUMN IF NOT EXISTS assumptions JSONB DEFAULT '[]'::jsonb;
ALTER TABLE icp_profiles ADD COLUMN IF NOT EXISTS geography JSONB DEFAULT '[]'::jsonb;
ALTER TABLE icp_profiles ADD COLUMN IF NOT EXISTS pain_points JSONB DEFAULT '[]'::jsonb;

-- 12. Durable Agent Diagnostic Runs (Agent Health Center)
CREATE TABLE IF NOT EXISTS agent_diagnostic_runs (
    id VARCHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(64) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    agent_id VARCHAR(64) NOT NULL,
    agent_name VARCHAR(128) NOT NULL,
    mode VARCHAR(16) NOT NULL DEFAULT 'live',
    status VARCHAR(32) NOT NULL,
    duration_ms INTEGER DEFAULT 0,
    model_used VARCHAR(128),
    guilds_run_id VARCHAR(64),
    summary TEXT,
    sanitized_error TEXT,
    checks JSONB DEFAULT '[]'::jsonb,
    raw_output JSONB,
    started_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_diag_runs_workspace ON agent_diagnostic_runs(workspace_id, completed_at DESC);
CREATE INDEX IF NOT EXISTS idx_diag_runs_agent ON agent_diagnostic_runs(workspace_id, agent_id, completed_at DESC);

-- 13. Bounded Multi-Agent Workflow Runs
CREATE TABLE IF NOT EXISTS workflow_runs (
    id VARCHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(64) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    workflow_type VARCHAR(64) NOT NULL DEFAULT 'COMPANY_TO_ICP',
    idempotency_key VARCHAR(128),
    status VARCHAR(32) NOT NULL,
    current_stage VARCHAR(64),
    input_payload JSONB DEFAULT '{}'::jsonb,
    stages JSONB DEFAULT '[]'::jsonb,
    output_icp_id VARCHAR(64),
    error_message TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_idempotency
  ON workflow_runs(workspace_id, workflow_type, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workflow_workspace ON workflow_runs(workspace_id, created_at DESC);

-- 14. Additive Target Provenance & Campaign Diagnostics Columns (non-destructive)
ALTER TABLE target_accounts ADD COLUMN IF NOT EXISTS research_source VARCHAR(64) DEFAULT 'LEGACY_UNVERIFIED';
ALTER TABLE target_accounts ADD COLUMN IF NOT EXISTS workflow_run_id VARCHAR(64);
ALTER TABLE target_accounts ADD COLUMN IF NOT EXISTS company_summary TEXT;
ALTER TABLE target_accounts ADD COLUMN IF NOT EXISTS headquarters VARCHAR(255);
ALTER TABLE target_accounts ADD COLUMN IF NOT EXISTS provider_diagnostics JSONB DEFAULT '{}'::jsonb;
ALTER TABLE target_accounts ADD COLUMN IF NOT EXISTS researched_at TIMESTAMPTZ;
ALTER TABLE search_campaigns ADD COLUMN IF NOT EXISTS error_message TEXT;

-- 15. Cloud Auth Users & Tenant Workspace Mapping (prefixed gtm_users to avoid colliding with Guilds users table)
CREATE TABLE IF NOT EXISTS gtm_users (
    id VARCHAR(64) PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name VARCHAR(255) NOT NULL,
    workspace_id VARCHAR(64) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    role VARCHAR(32) NOT NULL DEFAULT 'OWNER',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gtm_users_workspace ON gtm_users(workspace_id);

-- 16. Encrypted Per-Workspace BYOK Credentials Vault (AES-256-GCM)
CREATE TABLE IF NOT EXISTS workspace_credentials (
    workspace_id VARCHAR(64) PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    encrypted_payload TEXT NOT NULL,
    iv VARCHAR(64) NOT NULL,
    auth_tag VARCHAR(64) NOT NULL,
    key_metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 17. Persistent Enrichment Jobs (Survives Backend Restarts & Serverless/PaaS Sleeps)
CREATE TABLE IF NOT EXISTS enrichment_jobs (
    id VARCHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(64) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    domain VARCHAR(255) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'pending',
    current_step VARCHAR(64) NOT NULL DEFAULT 'INIT',
    progress_updates JSONB DEFAULT '[]'::jsonb,
    result JSONB,
    guilds_run JSONB,
    error TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_enrichment_jobs_workspace ON enrichment_jobs(workspace_id, created_at DESC);

-- 18. Widen text metadata columns so ICP-derived campaign/company strings never fail VARCHAR(255)/(100) limits
ALTER TABLE search_campaigns ADD COLUMN IF NOT EXISTS current_target TEXT;
ALTER TABLE search_campaigns ALTER COLUMN name TYPE TEXT;
ALTER TABLE target_accounts ALTER COLUMN name TYPE TEXT;
ALTER TABLE target_accounts ALTER COLUMN industry TYPE TEXT;
ALTER TABLE target_accounts ALTER COLUMN employee_range TYPE TEXT;
ALTER TABLE technographic_observations ALTER COLUMN category TYPE TEXT;
ALTER TABLE technographic_observations ALTER COLUMN technology_name TYPE TEXT;
ALTER TABLE technographic_observations ALTER COLUMN detection_method TYPE TEXT;
ALTER TABLE job_postings ALTER COLUMN title TYPE TEXT;
ALTER TABLE job_postings ALTER COLUMN department TYPE TEXT;
ALTER TABLE job_postings ALTER COLUMN location TYPE TEXT;
ALTER TABLE account_contacts ALTER COLUMN full_name TYPE TEXT;
ALTER TABLE account_contacts ALTER COLUMN title TYPE TEXT;
ALTER TABLE account_contacts ALTER COLUMN seniority TYPE TEXT;
ALTER TABLE evidence_items ALTER COLUMN title TYPE TEXT;
ALTER TABLE evidence_items ALTER COLUMN signal_type TYPE TEXT;

-- 19. Persist Guilds agent execution trace & chats summary per search campaign
ALTER TABLE search_campaigns ADD COLUMN IF NOT EXISTS guilds_activity JSONB DEFAULT '{}'::jsonb;

-- 20. Persist target account logos & durable cross-workflow Guilds agent run history
ALTER TABLE target_accounts ADD COLUMN IF NOT EXISTS logo_url TEXT;

CREATE TABLE IF NOT EXISTS agent_run_history (
    id VARCHAR(96) PRIMARY KEY,
    workspace_id VARCHAR(64) NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    campaign_id VARCHAR(64) REFERENCES search_campaigns(id) ON DELETE SET NULL,
    target_domain VARCHAR(255),
    task_type VARCHAR(48) NOT NULL DEFAULT 'AGENT_TASK',
    agent_id VARCHAR(128),
    agent_name VARCHAR(128) NOT NULL,
    guild_id VARCHAR(128),
    guild_name VARCHAR(128),
    guilds_run_id VARCHAR(128),
    request_id VARCHAR(128),
    status VARCHAR(32) NOT NULL,
    model_used VARCHAR(128),
    prompt_preview TEXT,
    response_text TEXT,
    response_structured JSONB,
    error_message TEXT,
    duration_ms INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_history_ws_created
  ON agent_run_history(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_history_domain
  ON agent_run_history(workspace_id, target_domain, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_history_ws_guilds_run
  ON agent_run_history(workspace_id, guilds_run_id)
  WHERE guilds_run_id IS NOT NULL;

