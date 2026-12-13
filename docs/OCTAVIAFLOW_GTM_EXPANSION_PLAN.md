# SignalFlow GTM — Deep Account & Buying Intent Expansion Blueprint
### Tailored for Octaviaflow: AI Data Integration & Workflow Automation Platform

---

## 🎯 Executive Overview & Objectives

As a B2B sales intelligence engine for **Octaviaflow** (an AI-native data integration and workflow automation platform), basic company lookups are not enough to close enterprise deals. To close contracts with **CTOs, CEOs, Founders, and VPs of Engineering**, you need **verifiable operational pain signals**:

1. **Job Board & Hiring Intelligence**:
   - Are they actively hiring Data Engineers, Backend Engineers, or Integration Leads?
   - Do their job descriptions specifically mention custom ETL scripts, Airflow, Kafka, fragmented APIs, or tech debt?
   - *If a company has 3 open Data Engineering roles, they are bleeding engineering hours on pipeline maintenance — making Octaviaflow an immediate high-ROI solution.*
2. **Company Content, Newsletters & Releases**:
   - What are they shipping on their changelog?
   - What challenges, migrations, or customer pain points are discussed in their engineering blog or newsletter?
3. **CTO / CEO Stakeholder Qualification Matrix**:
   - Map each discovered stakeholder to specific Octaviaflow value propositions.
4. **Persistent Database Storage (PostgreSQL / Neon)**:
   - Store every company, stakeholder, job posting, technographic observation, and intent score in relational PostgreSQL tables.
   - Build a searchable historical repository of target accounts.

---

## 🏗️ 1. Real-Time Job Postings & ATS Extraction Pipeline ($0 Cost)

Over 85% of modern high-growth tech companies host their job boards on one of 4 major Applicant Tracking Systems (ATS). Crucially, **all of them provide public, unauthenticated JSON endpoints at $0 cost and 0 API keys required**:

```mermaid
graph TD
    Domain[Target Domain: e.g. octaviaflow.com] --> Prober[ATS Subdomain Prober]
    Prober -->|Probe greenhouse.io| GH["Greenhouse Public API<br/>boards-api.greenhouse.io/v1/boards/{company}/jobs"]
    Prober -->|Probe lever.co| LEV["Lever Public API<br/>api.lever.co/v0/postings/{company}?mode=json"]
    Prober -->|Probe ashbyhq.com| ASH["Ashby Public API<br/>api.ashbyhq.com/posting-api/job-board/{company}"]
    Prober -->|Probe workable.com| WRK["Workable Public API<br/>apply.workable.com/api/v1/widget/accounts/{company}"]
    Prober -->|Direct HTML fallback| SCR["Firecrawl / Cheerio Scraper<br/>/{domain}/careers"]

    GH --> Extractor[Job Pain & NLP Extractor]
    LEV --> Extractor
    ASH --> Extractor
    WRK --> Extractor
    SCR --> Extractor

    Extractor --> Scoring["Intent Engine: Data / Pipeline Pain Match"]
```

### Supported Zero-Cost Public Job Board APIs:
1. **Greenhouse API** (`GET https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true`):
   - Returns all active job titles, departments, office locations, and full job descriptions in structured JSON.
2. **Lever API** (`GET https://api.lever.co/v0/postings/{slug}?mode=json`):
   - Returns open postings with team categories, requirements, and full descriptions.
3. **Ashby API** (`POST https://api.ashbyhq.com/posting-api/job-board/{slug}`):
   - Returns structured postings with compensation, requirements, and job links.
4. **Workable API** (`GET https://apply.workable.com/api/v1/widget/accounts/{slug}`):
   - Returns all open roles and application requirements.

### Keyword Pain & Stack Matching for Octaviaflow:
The engine parses job descriptions for high-intent trigger terms:
- **Data Movement Pain**: `ETL`, `ELT`, `data pipelines`, `data warehouse`, `fragmented data`, `data sync`, `custom scripts`, `workflow orchestration`.
- **Infrastructure Stacks**: `Airflow`, `Prefect`, `Dagster`, `Fivetran`, `dbt`, `Kafka`, `Snowflake`, `Databricks`, `BigQuery`, `PostgreSQL`.
- **Target Role Titles**: `Data Engineer`, `Analytics Engineer`, `Integration Specialist`, `Backend Engineer (Data)`, `Head of Data`.

---

## 📰 2. Newsletters, Blogs & Changelog RSS Pipeline ($0 Cost)

Instead of relying on commercial scrapers, almost every B2B company publishes an open RSS/Atom feed or sitemap:

```mermaid
graph TD
    Domain[Target Domain] --> RSSFinder[Feed & Changelog Scanner]
    RSSFinder --> F1["/blog/rss.xml"]
    RSSFinder --> F2["/feed"]
    RSSFinder --> F3["/changelog"]
    RSSFinder --> F4["Substack: {slug}.substack.com/feed"]
    
    F1 & F2 & F3 & F4 --> Parser[XML / Atom Feed Parser]
    Parser --> NLP["Signal Classifier: Launches, Milestones, Tech Debt"]
```

### Zero-Cost Public Sources:
1. **Standard RSS / Atom Discovery**:
   - Checks `/{domain}/feed`, `/{domain}/rss`, `/{domain}/blog/feed`, and `/{domain}/blog/rss.xml`.
   - Native Node.js XML parser reads titles, publication dates, author, and summaries.
2. **Substack Feed Detection**:
   - Inspects DNS TXT or web links for Substack newsletters (`https://{company}.substack.com/feed`).
3. **Changelog & Release Notes**:
   - Scrapes `/{domain}/changelog` or `/{domain}/releases` to calculate product launch velocity.

---

## 🗄️ 3. PostgreSQL Database Schema (Neon / Pg)

To turn SignalFlow GTM into a persistent CRM & Account Intelligence asset, we store every entity in PostgreSQL:

```sql
-- 1. Accounts
CREATE TABLE companies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    domain VARCHAR(255) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    industry VARCHAR(100),
    employee_count INTEGER,
    employee_range VARCHAR(50),
    headquarters_city VARCHAR(100),
    headquarters_country VARCHAR(100),
    website_url TEXT,
    logo_url TEXT,
    linkedin_url TEXT,
    twitter_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 2. Open Job Postings & ATS Signals
CREATE TABLE company_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    department VARCHAR(100),
    location VARCHAR(150),
    job_url TEXT,
    ats_source VARCHAR(50), -- 'GREENHOUSE', 'LEVER', 'ASHBY', 'WORKABLE', 'HTML'
    detected_tech_keywords TEXT[], -- ['Airflow', 'Snowflake', 'Python', 'ETL']
    has_data_pipeline_pain BOOLEAN DEFAULT FALSE,
    posted_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 3. Company Content, Newsletters & Changelogs
CREATE TABLE company_content_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    source_type VARCHAR(50), -- 'BLOG_RSS', 'NEWSLETTER', 'CHANGELOG', 'PRESS'
    snippet TEXT,
    published_at TIMESTAMP WITH TIME ZONE,
    relevance_score INTEGER DEFAULT 70,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 4. Technographics (DNS & HTTP Probes)
CREATE TABLE company_technographics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    category VARCHAR(100) NOT NULL,
    status VARCHAR(50) DEFAULT 'Observed',
    detected_via VARCHAR(50) NOT NULL, -- 'DNS_MX', 'DNS_TXT', 'HTML_SCRIPT', 'JOB_POST'
    evidence TEXT,
    confidence_score INTEGER DEFAULT 90,
    last_seen_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 5. Decision-Maker Leads
CREATE TABLE leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    full_name VARCHAR(255) NOT NULL,
    first_name VARCHAR(100),
    last_name VARCHAR(100),
    title VARCHAR(255) NOT NULL,
    department VARCHAR(100),
    seniority VARCHAR(50), -- 'C_LEVEL', 'VP', 'DIRECTOR', 'MANAGER'
    email VARCHAR(255),
    email_status VARCHAR(50) DEFAULT 'verified',
    linkedin_url TEXT,
    source VARCHAR(50) DEFAULT 'Apollo/Hunter',
    confidence_score INTEGER DEFAULT 85,
    octaviaflow_buyer_persona VARCHAR(50), -- 'TECH_DECISION_MAKER', 'EXECUTIVE_SPONSOR', 'OPS_CHAMPION'
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 6. Intent Dossiers & Outreach Syntheses
CREATE TABLE intent_dossiers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    icp_fit_score INTEGER NOT NULL,
    buying_intent_score INTEGER NOT NULL,
    data_confidence_score INTEGER NOT NULL,
    priority_score INTEGER NOT NULL,
    pipeline_pain_summary TEXT,
    recommended_angle TEXT,
    suggested_email_subject TEXT,
    suggested_email_body TEXT,
    suggested_cta TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX idx_companies_domain ON companies(domain);
CREATE INDEX idx_jobs_company_id ON company_jobs(company_id);
CREATE INDEX idx_leads_company_id ON leads(company_id);
CREATE INDEX idx_dossiers_company_id ON intent_dossiers(company_id);
```

---

## 🎯 4. Stakeholder Qualification Matrix for Octaviaflow

To give you complete confidence before reaching out, the engine maps target roles to exact pain points:

| Stakeholder Role | Role Classification | Pain Point Detected from Jobs / News | Tailored Octaviaflow Pitch Hook |
| :--- | :--- | :--- | :--- |
| **CTO / VP Engineering** | *Technical Decision Maker* | Team maintaining custom scripts; high engineering churn on ETL pipelines. | *"Saw your team is hiring for data engineering — Octaviaflow eliminates custom pipeline maintenance with automated data movement."* |
| **Head of Data / Chief Data Officer** | *Core Buyer* | Fragmented data warehouses; brittle cron jobs; schema drift. | *"Notice you're scaling your stack with Snowflake/Postgres; Octaviaflow provides unified workflow orchestration with zero maintenance."* |
| **CEO / Founder** | *Executive Sponsor* | Engineering velocity blocked by infrastructure overhead; scaling growing pains. | *"Congrats on the recent expansion milestone — Octaviaflow helps your engineering team ship product features 4x faster by automating data plumbing."* |
| **COO / VP Operations** | *Operational Champion* | Cross-tool data silos between CRM (HubSpot), payment gateways (Stripe), and internal ops. | *"Notice your operations are scaling across HubSpot and internal tools; Octaviaflow automates cross-system workflows with zero code bottlenecks."* |

---

## 🛠️ 5. Phased Implementation Roadmap

```mermaid
gantt
    title SignalFlow GTM Enterprise Roadmap
    dateFormat  YYYY-MM-DD
    section Phase 1: ATS & Jobs
    ATS Board Scrapers (GH, Lever, Ashby)     :2026-10-14, 3d
    Job Post NLP & Pipeline Pain Extractor     :2026-10-17, 2d
    section Phase 2: Content & Newsletters
    RSS & Changelog Scanner                   :2026-10-19, 2d
    Content Signal Ingestion                  :2026-10-21, 2d
    section Phase 3: PostgreSQL Database
    Neon / PostgreSQL Migration Scripts       :2026-10-23, 2d
    Database Repository Layer & ORM           :2026-10-25, 3d
    section Phase 4: UI Enhancements
    Job Postings Drawer & Cards               :2026-10-28, 2d
    Target Role Buyer Qualification Badge     :2026-10-30, 2d
    Saved Accounts Database View              :2026-11-01, 3d
```

### Phase 1: ATS Job Scraping Service (`apps/backend/src/services/atsDetector.ts`)
- Automatically probes `{domain}` on Greenhouse, Lever, Ashby, Workable public JSON endpoints.
- Extracts total open positions, job titles, and flags data integration keywords.

### Phase 2: RSS / Newsletter Feed Ingestion (`apps/backend/src/services/contentDetector.ts`)
- Scans `/{domain}/feed`, `/{domain}/blog/rss.xml`, Substack feeds.
- Extracts recent articles, announcements, and tech changes.

### Phase 3: PostgreSQL Persistence Layer (`packages/shared/src/db/` or backend repository)
- Provisions database connection via `DATABASE_URL` (using `@fastify/postgres` or `pg` / `drizzle`).
- Auto-saves every completed search into the PostgreSQL database.

### Phase 4: Enhanced Dossier UI (`apps/web/components/DossierView.tsx`)
- Adds a **Job Openings & Hiring Intelligence** tab showing all active roles and detected stack keywords.
- Adds a **Company Content & Newsletters** feed.
- Adds an **"Accounts Database"** navigation page showing all previously analyzed leads with their Priority Scores and 1-click re-inspection.
