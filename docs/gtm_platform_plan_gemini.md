# GTM Automation & Intelligence Platform: Architectural Blueprint & Master Plan

## 1. Executive Summary & Vision

The platform is an autonomous **Go-To-Market (GTM) Search & Lead Enrichment Engine** designed to identify target accounts, uncover high-intent decision-makers, detect platform/tech stack usage, aggregate real-time web intelligence (news, PR, hiring triggers), and calculate a **Buyer Intent Score** against any user-defined product/service offering.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        NEXT.JS MODERN UI                               │
│        (Search Console • Company Intelligence • Intent Dossier)        │
└──────────────────────────────────┬─────────────────────────────────────┘
                                   │ Next.js API Proxy / BFF
                                   ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        FASTAPI / BACKEND CORE                          │
│   ┌────────────────────────────────────────────────────────────────┐   │
│   │                     ORCHESTRATION PIPELINE                     │   │
│   └──────┬──────────────┬──────────────┬─────────────┬─────────────┘   │
└──────────┼──────────────┼──────────────┼─────────────┼─────────────────┘
           │              │              │             │
           ▼              ▼              ▼             ▼
┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐
│ LEAD SOURCES │  │ TECHNOGRAPHY │  │ WEB & NEWS   │  │ INTENT SCORING   │
│ • Apollo.io  │  │ • DNS Probe  │  │ • Firecrawl  │  │ • Value Match    │
│ • Hunter.io  │  │ • Wappalyzer │  │ • Brave API  │  │ • Trigger Events │
│ • Snov.io    │  │ • Script TAG │  │ • Google CSE │  │ • AI Reasoner    │
│ • SERP Dork  │  │ • Header API │  │ • News RSS   │  │ • Custom Pitch   │
└──────────────┘  └──────────────┘  └──────────────┘  └──────────────────┘
```

---

## 2. Multi-Source Lead Provider & Free-Tier Strategy

A core constraint is extracting maximum value without requiring upfront credit card commitments or enterprise paywalls.

| Provider | Free Tier Allowance | No Card Required? | Best Used For | Fallback / Workaround |
| :--- | :--- | :--- | :--- | :--- |
| **Apollo.io** | 10,000 monthly free email lookups on web UI; basic developer API key | Yes | Stakeholder contact discovery (Title, Seniority, LinkedIn, Verified Email) | Direct API calls + Apollo Search API endpoints |
| **Hunter.io** | 25 free searches & 50 verifications / month | Yes | Domain search (lists all emails under domain) and email syntax pattern verification (`first.last@domain.com`) | Secondary email verification fallback |
| **Snov.io** | 50 credits / month | Yes | Direct domain prospecting & bulk verification | Extra fallback when Hunter reaches monthly cap |
| **Lusha** | 5 credits / month | Yes | High-accuracy direct-dial phone and B2B emails | Reserved for high-value VIP leads |
| **ZoomInfo** | None (Sales demo only, strictly enterprise contracts) | No | Enterprise database | **Alternative**: Google SERP Dorking (`site:linkedin.com/in "Company Name" "VP Sales"`) + Hunter email pattern generation |
| **Clearbit (HubSpot)**| Deprecated free API | No | Formerly used for logo/domain lookup | Free alternatives: Google Favicon API, Logo.dev free tier, Brandfetch free tier |

### The "Waterfall" Lead Resolution Algorithm
When a user searches for a domain (e.g., `stripe.com`) or email:
1. **Domain Firmographics**: Pull company name, industry, size, location, and social links.
2. **Email Syntax Guessing & Verification**:
   - Query Hunter.io / Apollo to identify the predominant email pattern (e.g., `{first}.{last}@{domain}`).
   - Cross-check MX records and SPF records to test SMTP deliverability.
3. **Decision Maker Prospecting**:
   - Target ICP roles specified by the user (e.g., *CEO, Founder, VP Marketing, Head of Sales, CTO*).
   - Use Apollo Search API / Google LinkedIn Dorking to resolve stakeholder identities.

---

## 3. Technographic & Platform Usage Detection (Zero API Cost)

Users need to know **which platforms, CMS, CRM, analytics, payments, and infrastructure** a company uses. We achieve this with high precision using three complementary, completely free methods:

### Method A: DNS & Mail Server Inspection (Free & Instant)
By performing asynchronous DNS queries on MX, TXT, and CNAME records, we reveal internal tooling:
- **Email & Productivity**: Google Workspace (`aspmx.l.google.com`), Microsoft 365 (`protection.outlook.com`).
- **CRM & Outbound**: HubSpot (`hubspot-site-verification`), Salesforce, SendGrid, Mailgun, Postmark, Klaviyo.
- **Support & Security**: Zendesk, Intercom, Cloudflare, Atlassian.

### Method B: Native Open-Source Technographic Prober (Wappalyzer / Custom RegEx)
Using `wappalyzer-core` or a custom lightweight signatures engine against the target website's HTML headers, cookies, scripts, and meta tags:
- **E-Commerce**: Shopify, WooCommerce, Magento, BigCommerce, Stripe, PayPal.
- **Frontend / CMS**: Next.js, WordPress, Webflow, Framer, React, Vue, Gatsby.
- **Marketing / Analytics**: Google Analytics 4, Segment, Mixpanel, Hotjar, Facebook Pixel, TikTok Pixel.
- **Chat / Support Widgets**: Crisp, Intercom, Drift, Zendesk Chat.

### Method C: Firecrawl Deep Script & Asset Inspection
When Firecrawl scrapes the homepage and subpages, our backend parses `<script src="...">` and `<link>` tags to catch obfuscated third-party SDKs and tracking beacons.

---

## 4. Web Intelligence, News & Trigger Events Engine

To validate buyer intent, the platform searches for **real-time trigger events** that signal willingness to purchase:

```mermaid
flowchart LR
    A[Target Domain / Company] --> B[Brave Search API]
    A --> C[Google Custom Search / Serper]
    A --> D[Firecrawl Scraper]
    
    B -->|News & PR Queries| E[Trigger Event Aggregator]
    C -->|Exec Hires & Expansions| E
    D -->|Careers Page & Pricing Extraction| E
    
    E --> F[Synthesized Intelligence Feed]
```

### Search Queries Executed Automatically:
1. **Funding & Financial Events**: `"{Company}" (funding OR raised OR series OR valuation OR acquisition)`
2. **Leadership & Hiring Triggers**: `"{Company}" (hired OR appoints OR "VP of" OR expanding OR "now hiring")`
3. **Pain Points & Growth Problems**: `"{Company}" (challenges OR overhaul OR migrating OR outage OR expansion)`
4. **Product Launches & News**: `"{Company}" (launches OR announces OR partnership OR unveils)`

### Firecrawl Integration:
- **Markdown Conversion**: Scrapes the company's `/about`, `/careers`, and `/pricing` or blog without bot-blocking issues.
- **Job Posting Extraction**: Analyzing active job descriptions reveals strategic priorities (e.g., hiring 10 outbound SDRs indicates a major sales expansion; hiring DevOps engineers signals cloud migration).

---

## 5. Intent Scoring & Buyer Propensity Algorithm

The platform does not merely provide raw data; it calculates an actionable **Buyer Propensity Score (0–100%)** based on the user's specific product or service.

### Input Parameters Configured by User:
- **User's Offering**: e.g., *"We provide high-converting outbound lead gen and email infrastructure for B2B SaaS companies."*
- **Target ICP Criteria**: Team size, geography, target stack (e.g., must use HubSpot or Salesforce).

### Intent Formula Matrix:
$$\text{Intent Score} = (W_{\text{fit}} \times S_{\text{firmographic}}) + (W_{\text{tech}} \times S_{\text{technographic}}) + (W_{\text{news}} \times S_{\text{triggers}}) + (W_{\text{pain}} \times S_{\text{pain\_points}})$$

| Dimension | Weight | Signals Evaluated |
| :--- | :--- | :--- |
| **Firmographic Fit** | 20% | Headcount, geography, target industry, B2B/B2C alignment |
| **Technographic Compatibility** | 25% | Uses complementary software, lacks essential tooling, or uses legacy competitor |
| **Recent Trigger Events** | 35% | New round of funding, executive leadership changes in the past 90 days, rapid hiring |
| **Strategic Pain Points** | 20% | Expansion challenges, tech migration announcements, job listing requirements |

### AI Synthesis Output (Structured JSON):
- **Overall Intent Grade**: `High`, `Moderate`, or `Low`
- **Top 3 Buying Triggers**: Concrete proof points with source URLs.
- **Recommended Angle of Approach**: What value proposition will resonate most with the decision-maker.
- **Auto-Generated Hyper-Personalized Pitch Draft**: A cold outreach email referencing their exact recent news and tech stack.

---

## 6. End-to-End System Architecture

```mermaid
sequenceDiagram
    autonumber
    actor User as User Browser
    participant NextUI as Next.js Dashboard
    participant NextBFF as Next.js API Proxy (BFF)
    participant Backend as FastAPI Enrichment Backend
    participant Worker as Background Task / Pipeline
    participant External as External APIs (Firecrawl, Brave, Apollo)
    participant DB as Neon PostgreSQL

    User->>NextUI: Enter Domain / Email / Search Query
    NextUI->>NextBFF: POST /api/proxy/enrichment/start
    NextBFF->>Backend: POST /v1/enrich (with JWT / API Secret)
    Backend->>DB: Create Job Record (status: PENDING)
    Backend-->>NextBFF: Return Job ID
    NextBFF-->>NextUI: Return Job ID & Polling / SSE Stream Endpoint

    Backend->>Worker: Trigger Async Pipeline
    Worker->>External: Step 1: DNS & Technographics
    Worker->>External: Step 2: Apollo / Hunter Stakeholders
    Worker->>External: Step 3: Brave & Google News Discovery
    Worker->>External: Step 4: Firecrawl Career / About Scraping
    Worker->>Backend: Step 5: LLM Intent & Pitch Synthesis
    Worker->>DB: Store Enriched Lead & Intent Analysis
    
    NextUI->>NextBFF: GET /api/proxy/enrichment/status/[id] (or SSE stream)
    NextBFF->>Backend: Fetch Latest Status & Results
    Backend-->>NextBFF: Job Complete with Full Dossier
    NextBFF-->>NextUI: Render Interactive Lead Dossier
```

---

## 7. Next.js API Proxy (BFF) Architecture

The UI is separated from the backend. The Next.js API routes serve as a **Backend-for-Frontend (BFF)** with the following responsibilities:
1. **API Key Security**: Private backend endpoints, service secrets, and API credentials are kept strictly server-side.
2. **Request Sanitization & Rate Limiting**: Prevents abuse and enforces client-side rate limits.
3. **Response Caching**: Caches enrichment results for frequently requested domains.
4. **SSE / WebSocket Proxying**: Proxies real-time streaming progress logs from the backend to the UI.

### Implementation Blueprint:
- `apps/web/app/api/proxy/[...path]/route.ts`: Universal proxy handler forwarding requests to `process.env.BACKEND_API_URL` with bearer authorization.
- `apps/web/app/dashboard/search/page.tsx`: Interactive search and domain reconnaissance interface.
- `apps/web/app/dashboard/leads/[id]/page.tsx`: Lead intelligence dossier detailing company overview, tech stack badges, trigger events timeline, decision makers, and intent score.

---

## 8. Database Schema Blueprint (PostgreSQL / Neon)

```sql
-- 1. Accounts / Targets
CREATE TABLE companies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    domain VARCHAR(255) UNIQUE NOT NULL,
    name VARCHAR(255),
    description TEXT,
    industry VARCHAR(100),
    employee_range VARCHAR(50),
    estimated_revenue VARCHAR(50),
    country VARCHAR(100),
    logo_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 2. Technographic Profile
CREATE TABLE company_technographics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID REFERENCES companies(id) ON DELETE CASCADE,
    category VARCHAR(100), -- 'CRM', 'CMS', 'Analytics', 'Payments', 'Cloud'
    technology_name VARCHAR(100),
    confidence_score NUMERIC(3, 2), -- 0.00 to 1.00
    detected_via VARCHAR(50) -- 'DNS', 'Wappalyzer', 'ScriptTag', 'Header'
);

-- 3. Stakeholders & Leads
CREATE TABLE leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID REFERENCES companies(id) ON DELETE CASCADE,
    full_name VARCHAR(255),
    first_name VARCHAR(100),
    last_name VARCHAR(100),
    title VARCHAR(255),
    department VARCHAR(100),
    seniority VARCHAR(50),
    email VARCHAR(255),
    email_status VARCHAR(50), -- 'verified', 'guessed', 'catch_all', 'invalid'
    linkedin_url TEXT,
    phone VARCHAR(50),
    source VARCHAR(50) -- 'Apollo', 'Hunter', 'SERP'
);

-- 4. News & Trigger Events
CREATE TABLE trigger_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID REFERENCES companies(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    snippet TEXT,
    source_url TEXT,
    published_date TIMESTAMP WITH TIME ZONE,
    category VARCHAR(50), -- 'Funding', 'Hiring', 'Product', 'Expansion'
    importance_rating VARCHAR(20) -- 'High', 'Medium', 'Low'
);

-- 5. Intent Evaluation
CREATE TABLE intent_analyses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID REFERENCES companies(id) ON DELETE CASCADE,
    user_offering_summary TEXT NOT NULL,
    intent_score INTEGER CHECK (intent_score BETWEEN 0 AND 100),
    intent_rating VARCHAR(20), -- 'High', 'Moderate', 'Low'
    reasoning_summary TEXT,
    buying_signals JSONB, -- Array of proof points
    recommended_angle TEXT,
    suggested_email_pitch TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
```

---

## 9. Phased Execution Roadmap

### Phase 1: Foundation & Project Scaffolding
- Set up monorepo / clean directory structure:
  - `web/`: Next.js 15+ App Router, Tailwind CSS, Lucide icons, shadcn design tokens.
  - `backend/`: FastAPI backend with modular service layers.
- Implement the Next.js API Proxy (`/api/proxy/[...path]`).

### Phase 2: Technographic & Lead Discovery Service
- Implement DNS query service for MX/TXT/CNAME parsing.
- Implement HTML header & script tag technographic scanner.
- Integrate Hunter.io & Apollo free-tier API wrappers with graceful fallbacks.

### Phase 3: Web Reconnaissance & Trigger News Engine
- Integrate Brave Search API & Google CSE/Serper for real-time news and PR.
- Integrate Firecrawl for deep clean markdown extraction of landing pages & careers.

### Phase 4: Intent Scoring Engine & Prompt Architecture
- Build the LLM reasoning pipeline (structured output generation for fit score, trigger events, and customized outreach pitches).

### Phase 5: High-Converting Next.js UI & Live Progress Stream
- Build Search console with instant domain/email lookups.
- Build Interactive Company Dossier with live pipeline progress (step-by-step progress cards).
- Export to CSV/CRM integration options.
