# B2B GTM Intelligence Workflow & Agent Health Architecture

## 1. Actual Architecture Discovered

SignalFlow GTM is a decoupled, modular TypeScript application consisting of:
- **Frontend (`apps/web`)**: Next.js 14 App Router, React 18, Tailwind CSS, Lucide icons, running on `http://localhost:3000`. Uses a Backend-for-Frontend (BFF) proxy at `/api/proxy/[...path]` with native Server-Sent Events (SSE) streaming pass-through.
- **Backend API (`apps/backend`)**: Fastify Node.js TypeScript modular service running on `http://localhost:4001`. Implements 13 Model Context Protocol (MCP) tools, REST endpoints, and background job event streaming.
- **Shared Domain Core (`packages/shared`)**: Shared types, Zod schemas, and a deterministic 3-pillar intent scoring engine with exponential half-life time decay.
- **Database (`apps/backend/src/db`)**: Production PostgreSQL schema with automated schema migrations. Enhanced with resilient connection failover to serverless Neon PostgreSQL (`neondb`), maintaining 100% persistence and schema integrity even if local Docker instances are paused.
- **Multi-Agent Orchestrator (`apps/guilds` & `guilds/gtm-research-guild.json`)**: Configured recipe defining the 4 specialized agent roles, tool permissions, and group coordination.

---

## 2. Four Agents & Target Role Mapping

The 4 actual agents configured in `guilds/gtm-research-guild.json` map directly to the target architecture roles:

| Target Architecture Role | Actual Guilds Agent Role | Agent ID | Responsibilities & Focus | Configured MCP Tools |
| :--- | :--- | :--- | :--- | :--- |
| **1. Scout / ICP Strategist** | `gtm-scout` | `agent_scout` | Lead orchestrator: account discovery, target prioritization, and ICP matching. Formulates target market scope and enforces credit budgets. | `search_companies`, `get_company_profile`, `research_company`, `get_provider_usage_budget` |
| **2. Company Intelligence Researcher** | `firmographic-analyst` | `agent_researcher` | Deep firmographic audit: verified technology stack, infrastructure, DNS MX/TXT records, and HTTP web response headers. | `get_company_profile`, `get_technology_observations`, `get_company_evidence`, `research_company`, `search_company_news` |
| **3. Decision-Maker Finder** | `buying-signal-tracker` | `agent_contact` | Executive decision-makers (CTO, VP Eng, Head of Data), verified emails, recent funding, leadership moves, and time-decay buying signals. | `search_decision_makers`, `find_business_email`, `verify_business_email`, `get_contact_profile`, `get_company_buying_signals` |
| **4. Evidence Reviewer** | `dossier-architect` | `agent_reviewer` | Adversarial audit, SSRF defense, prompt injection rejection, duplicate signal elimination, and synthesis into unified sales dossiers. | `get_company_evidence`, `get_research_job_status`, `verify_business_email`, `get_provider_usage_budget` |

### How Outputs are Exchanged Across the Pipeline:
1. **User Input / Company Profile** ➔ **Scout**: Analyzes company capabilities and generates structured ICP criteria (`targetIndustries`, `useCases`, `buyerRoles`, `buyingTriggers`, `exclusions`, `assumptions`).
2. **Scout ICP** ➔ **Researcher**: Discovers candidates and conducts deep technical audits (DNS MX/TXT, HTTP script tags, career page ATS job postings) to extract observable technologies and firmographics.
3. **Researcher Findings** ➔ **Decision-Maker Finder**: Takes target domains and role criteria to match verified executive contacts via authorized APIs (Apollo/Hunter), recording verification deliverability status.
4. **All Raw Findings** ➔ **Evidence Reviewer**: Filters out SSRF URLs and prompt injection attacks, eliminates duplicate claims, flags inferences vs confirmed facts, and runs deterministic 3-pillar scoring.

---

## 3. Agent Health Center & Diagnostic UI

The dedicated diagnostic center is available via the **Agent Health** tab in the main navigation.

### Diagnostic Modes:
- **Configuration Health**: High-speed inspection of agent registration, MCP tool presence, provider authorization status, and sandbox boundaries without consuming API credits.
- **Live Task Verification**: Executes bounded, safe live test operations:
  - **Scout**: Synthesizes a structured ICP from a controlled test profile, validating schema constraints (`ScoutIcpOutputSchema`).
  - **Researcher**: Conducts bounded domain research (`stripe.com`), confirming source URLs, publication timestamps, and tech observations.
  - **Decision-Maker Finder**: Verifies provider tool bindings. If API keys are missing, flags status as `BLOCKED` rather than fabricating people or emails.
  - **Evidence Reviewer**: Processes a controlled dataset containing 2 valid claims, 1 SSRF attack (`169.254.169.254`), 1 prompt injection, and 1 duplicate. Verifies that 2 are rejected and 1 duplicate is eliminated.
- **End-to-End Workflow Verification**: Executes the full 4-agent data handoff chain and validates the final dossier and scoring contract.
- **Diagnostic Run History**: Persists timestamps, run IDs, durations, failed steps, and sanitized errors.

---

## 4. End-to-End B2B Workflow Lifecycle

### Phase 1: Research User's Company (Portfolio A)
- **Input**: Company name, domain, optional product description.
- **Intelligence Gathering**: Company Intelligence Researcher inspects live web headers, meta descriptions, and DNS records.
- **Evidence Review**: Extracts products, value propositions, customer pains, and verified facts.
- **Persistence**: Persisted to `company_portfolios` table (`portfolio_type: USER_COMPANY`).
- **User Review**: Displayed in editable form with confirmation required.

### Phase 2: Scout's ICP Generation & Approval (Stage 2)
- **Generation**: Scout synthesizes draft ICP based on Portfolio A facts.
- **Schema**: Covers target industries, employee ranges, target roles, required technologies, buying triggers, disqualification rules, and documented assumptions.
- **Versioning**: Saved in `icp_profiles` with incremental version numbers (`version`), creator, and `is_active` flag.
- **Approval**: User approval locks the active version; past campaigns preserve their historical ICP reference.

### Phase 3: Natural-Language Search Campaign (Stage 3 & 4)
- **Workspace**: Search console accepting prompts (e.g. *"Find 50–500 employee B2B SaaS companies in the US and UK with growing data infrastructure needs..."*).
- **Query Planner**: Parsed into structured criteria (geography, employee ranges, target industries, required technologies, buying triggers, decision-maker roles).
- **Candidate Discovery**: Queries permitted providers (Serper, Tavily), normalizes domains, deduplicates records, and enforces credit budgets.
- **Persistence**: Saved in `search_campaigns` table.

### Phase 4: Target Company Dossier & Contact Discovery (Stage 5)
- **Firmographic Dossier**: Business model, verified overview, employee count, city/country.
- **Observed Technographics**: Zero-cost DNS MX/TXT lookups (Google Workspace, SendGrid, etc.), HTTP script fingerprints (Next.js, Cloudflare, Segment), and ATS job post observations.
- **Decision-Maker Discovery**: Queries authorized providers for CTO, VP Engineering, and Head of Data roles with deliverability status (`VERIFIED`, `UNVERIFIED`, `UNAVAILABLE`, `NOT_FOUND`).
- **Evidence Provenance**: Links to source URLs, dates, and confidence levels.

### Phase 5: Deterministic Explainable Scoring
Three independent scoring pillars:
1. **ICP Fit Score (0–100%)**: Evaluates industry match, employee size fit, tech compatibility, and target role presence.
2. **Buying-Intent Score (0–100%)**: Calculates decayed trigger points using exponential half-life time decay:
   $$\text{Decayed Weight} = \text{Base Weight} \times 0.5^{(\text{age} / \text{half-life})}$$
3. **Data-Confidence Score (0–100%)**: Measures email verification ratio, direct vs inferred tech observations, and source freshness.
4. **Adjustable Priority Formula**:
   $$\text{Priority Score} = 0.55 \times \text{ICP Fit} + 0.45 \times \text{Buying Intent}$$
- **Truthful Status Labels**:
  - `Strong ICP match`: High fit against approved criteria.
  - `Relevant opportunity signals`: Public evidence of hiring or tech change.
  - `Active buying evidence`: Explicit confirmation of procurement or RFP.
  - `Insufficient evidence`: Low data confidence requiring further research.

### Phase 6: Monitoring & Workflows (Stage 6)
- **Target Pipeline**: Monitored accounts in `monitoring_schedules` table.
- **Continuous Auditing**: Background worker checks for new job postings and tech stack changes.
- **Export**: One-click CSV export of prioritized leads.

---

## 5. Security & Reliability Model
- **SSRF Protection**: Regex blocklist rejecting loopback (`127.0.0.1`), private RFC1918 subnets, and AWS/GCP cloud metadata IP (`169.254.169.254`).
- **Prompt Injection Defense**: Sanitizes crawled text and disarms adversarial override instructions.
- **Sanitized Logging**: API keys, bearer tokens, and connection strings are masked across all diagnostic reports and logs.
- **Fault-Tolerant Fallback**: Automatic failover between database candidates and graceful fallback if external Guilds daemon is unreachable.

---

## 6. Automated Test Results
- **MCP Tool Declarations**: All 13 required GTM tools verified.
- **SSRF Defense**: Loopback, metadata, and private IP blocks verified.
- **Prompt Injection Defense**: Adversarial pattern detection verified.
- **Evidence Validation & Provenance**: Normalization and source metadata preservation verified.
- **Evidence Deduplication**: Elimination of repeated claims verified.
- **Deterministic Intent Scoring**: Mathematical reproducibility verified.
- **Agent Health Diagnostics**: Real test execution across all 4 agents verified.
- **End-to-End Pipeline Test**: Multi-agent output passing verified.
