# SignalFlow GTM — System & Multi-Agent Architecture

> **Live App**: [https://signalflow-gtm.onrender.com](https://signalflow-gtm.onrender.com)  
> **GitHub**: [https://github.com/codeWithkrish123/signalflow-gtm](https://github.com/codeWithkrish123/signalflow-gtm)

SignalFlow GTM is a multi-tenant **Bring-Your-Own-Key (BYOK)** B2B lead discovery, company intelligence, and buying-intent platform powered by **4 specialized Guilds agents** and a **deterministic 3-pillar scoring engine**.

---

## 1. End-to-End Cloud & Security Topology

```mermaid
flowchart LR
    U["Founder / B2B User Browser"] -->|"Same-Origin HTTPS + SSE"| WEB["Next.js 14 App Router + BFF Proxy (apps/web)"]
    WEB -->|"Server-to-Server Fetch + Cookies + x-forwarded-for"| API["Fastify 4 API Backend (apps/backend :4001)"]
    API -->|"scrypt + HMAC-SHA256 JWT + Rate Limits"| AUTH["Auth & Tenant Isolation Guard"]
    API -->|"AES-256-GCM Encrypted Per-Tenant Vault"| PG["Neon PostgreSQL 16 (16 Tables)"]

    API -->|"Parallel Signal Collection"| SIGNALS["DNS/HTTP/ATS ($0) + Tavily/Serper + Firecrawl + Apollo/Hunter"]
    API -->|"Cloud Mode: direct_byok"| BYOK["BYOK LLM Runner (OpenRouter / OpenAI / Gemini)"]
    API -.->|"Optional Local Mode: guilds"| GUILDS["Guilds.run Orchestrator (:8080) + GtmMcpServer (13 Tools)"]

    BYOK --> AGENTS["4 Specialized Guilds Agents"]
    GUILDS -.-> AGENTS
    AGENTS --> VALID["EvidenceValidator + Zod Contracts + Deterministic Scoring"]
    VALID --> PG
```

### Layer Responsibilities
- **Frontend & Same-Origin BFF (`apps/web`)**:
  - Next.js 14.2.35 App Router UI with Tailwind CSS and Lucide icons.
  - All API requests go same-origin through `apps/web/app/api/proxy/[...path]/route.ts`, which resolves `BACKEND_API_URL`, forwards `sf_session` session cookies, client IP headers (`cf-connecting-ip` / `x-forwarded-for`), and Server-Sent Events (`/v1/jobs/:id/stream`) transparently.
- **API, Auth & Encrypted BYOK Vault (`apps/backend`)**:
  - **Authentication (`authService.ts`)**: `AUTH_MODE=required` in cloud production hashes passwords with `crypto.scryptSync` and signs `sf_session` `HttpOnly` JWT cookies bound strictly to each user's `workspace_id` (query/body `workspaceId` spoofing is ignored).
  - **Encrypted BYOK Vault (`credentialVault.ts`)**: Personal LLM keys (`OpenRouter`, `OpenAI`, `Gemini`) and enrichment keys (`Tavily`, `Serper`, `Apollo`, `Hunter`, `Firecrawl`) are validated before saving (HTTP `422 INVALID_BYOK_LLM_KEY` on invalid LLM keys) and stored encrypted per workspace in `workspace_credentials` using **AES-256-GCM** (`CREDENTIALS_MASTER_KEY`). With `BYOK_STRICT_ISOLATION=true`, visitors never inherit server fallback keys.
- **Database (`apps/backend/src/db/schema.sql`)**:
  - Auto-migrates idempotently on startup with PostgreSQL advisory lock `74281092`.
  - Persists **16 tables**: `workspaces`, `gtm_users`, `workspace_credentials`, `company_portfolios`, `icp_profiles`, `workflow_runs`, `search_campaigns`, `target_accounts`, `technographic_observations`, `job_postings`, `account_contacts`, `evidence_items`, `monitoring_schedules`, `agent_diagnostic_runs`, `enrichment_jobs`, and `agent_run_history`.
- **Shared Contracts & Deterministic Scoring (`packages/shared`)**:
  - Zod runtime contracts plus pure mathematical scoring in `packages/shared/src/scoring/engine.ts`.

---

## 2. How the 4 Specialized Agents Work (`gtm-research-guild`)

The agent team (`guilds/gtm-research-guild.json`) separates research, contact auditing, verification, and strategy so no single prompt can fabricate facts or skip evidence checks:

| Agent Role ID | Display Role | Core Responsibility | Strict Guardrails |
| :--- | :--- | :--- | :--- |
| **`firmographic-analyst`** | Company Intelligence Researcher | Synthesizes company descriptions, products, HQ/size, observed tech stacks, and dated evidence claims (`FACT` vs `INFERENCE`). | Grounded strictly in DNS/HTTP, Firecrawl, Tavily, and Apollo org evidence with explicit `Unknown` reporting. |
| **`buying-signal-tracker`** | Decision-Maker Finder | Evaluates buyer personas, verified business emails, and active hiring intent from Apollo, Hunter.io, and public ATS feeds. | **Never** invents person names or guesses emails when APIs return empty or plan-limited results. |
| **`dossier-architect`** | Evidence Reviewer | Audits claims against source URLs, checks contradictions, filters duplicates, and blocks SSRF/prompt injections. | Paired with deterministic `EvidenceValidator.isSafeUrl()` and injection pattern checks. |
| **`gtm-scout`** | Scout & ICP Strategist | Translates seller capabilities into draft ICPs, parses natural-language buyer queries, and writes grounded outreach plays. | Cannot silently overwrite active ICPs; drafts enter `PENDING_APPROVAL` for human sign-off. |

---

## 3. User Journey & Pipeline Walkthrough

### Stage A — Onboarding & Human-Gated ICP (`COMPANY_TO_ICP`)
1. User enters their company name, domain, and short product description (`apps/backend/src/services/icpWorkflowService.ts`).
2. **Stage 1 (`firmographic-analyst`)**: Fetches homepage/docs (`safeFetch`), DNS/HTTP fingerprints, Firecrawl, Tavily, and Apollo org data to build a verified **Portfolio A** seller profile.
3. **Stage 2 (`dossier-architect`)**: Audits every claim in Stage 1 (`VALIDATED` vs `REJECTED`), stripping weak or unsafe items.
4. **Stage 3 (`gtm-scout`)**: Generates a **Draft ICP** (target industries, employee sizes, buyer roles, tech stack signals, buying triggers, disqualification rules).
5. The workflow pauses in **`PENDING_APPROVAL`** until the founder edits/approves it into the active ICP (`APPROVED`). If Stage 3 fails transiently, Stage 1–2 progress stays saved for instant resume (`POST /v1/workflows/:runId/retry`).

### Stage B — Natural-Language Discovery & Per-Target Research
1. User enters a plain-English search prompt (for example: *"Find 50–200 employee SaaS companies hiring data engineers and using Snowflake"*).
2. **`gtm-scout` (`QueryPlanner`)** anchors the prompt to the Active Approved ICP into structured search criteria.
3. **`TargetDiscoveryEngine`** searches Tavily + Serper, excludes job-board/directory hosts (`isEligibleDiscoveryCandidate`), and researches each candidate company **sequentially** (`targetResearchService.ts`):
   - **Step 1 (Parallel Signal Gathering)**: Native DNS (`MX`, `TXT/SPF`, `CNAME`), HTTP headers & HTML script tags, ATS job boards (Greenhouse, Lever, Ashby, Workable), Firecrawl `/careers` + homepage markdown, Tavily/Serper news, Apollo Org/People, and Hunter.io.
   - **Step 2 (4-Agent Sequential Guilds Run)**: Executes `firmographic-analyst` → `buying-signal-tracker` → `dossier-architect` → `gtm-scout` and streams real-time progress over SSE to the UI (`ProgressStepper` & `AgentWorkspaceView`), persisting traces into `agent_run_history` and `search_campaigns.guilds_activity`.

---

## 4. Dual LLM Execution Modes (`direct_byok` vs `guilds`)

`GuildsAdapter` (`apps/backend/src/services/guildsAdapter.ts`) supports two runtime modes cleanly without changing application workflows:

- **Cloud Multi-Tenant Mode (`LLM_RUNTIME_MODE=direct_byok`, `GUILDS_INTEGRATION_ENABLED=false`)**:
  - Used in public production deployments (`signalflow-gtm-backend.onrender.com`).
  - `byokLlmRunner.ts` executes the 4 role prompts directly against each tenant's encrypted **OpenRouter**, **OpenAI**, or **Gemini** API key—ensuring zero shared container state or cross-user quota leakage.
- **Local / Self-Hosted Guilds Mode (`LLM_RUNTIME_MODE=auto` or `guilds`, `GUILDS_INTEGRATION_ENABLED=true`)**:
  - Connects to an external **Guilds.run** Docker control plane (`:8080`), automatically provisions `gtm-research-guild`, syncs workspace keys, enforces 1 concurrent run per agent ID (avoiding HTTP `409`), and exposes **13 authorized GTM tools** via Model Context Protocol (`gtmMcpServer.ts` at `/mcp/sse` & `/mcp/messages`).

---

## 5. Deterministic 3-Pillar & Half-Life Intent Scoring

Implemented in `packages/shared/src/scoring/engine.ts` (`calculateDossierScores`, version `v1.0-halflife`), scoring is computed mathematically rather than guessed by LLMs:

1. **ICP Fit Score (`0–100`)**:
   - `industryFit * 0.35 + sizeFit * 0.25 + techFit * 0.20 + roleFit * 0.20` (with `-30` penalty if `negativeTechnologies` match).
2. **Buying Intent Score (`0–100`) with Exponential Half-Life Decay**:
   - Each signal contributes: `weight * 0.5^(ageInDays / halfLifeDays) * (relevanceScore / 100)`
   - Default half-lives: `HIRING` (`25w / 30d`), `FUNDING` (`20w / 90d`), `LEADERSHIP_CHANGE` (`20w / 60d`), `TECH_CHANGE` (`18w / 90d`), `CHALLENGE_OR_PAIN` (`20w / 60d`), `EXPANSION` (`15w / 60d`), `PRODUCT_LAUNCH` (`12w / 45d`), `PARTNERSHIP` (`10w / 60d`), `GENERAL_NEWS` (`5w / 30d`).
   - Scaled as `min(100, round(totalDecayedPoints * 1.4))`.
3. **Data Confidence Score (`0–100`)**:
   - `min(100, round(emailPoints * 0.5 + freshnessScore * 0.3 + signalBonus))` where verified direct emails score `85`, unverified pattern contacts `50`, and no contacts `30`.
4. **Priority Score (`0–100`)**:
   - `icpFitScore * weightFit + buyingIntentScore * weightIntent` (defaults: `0.40` Fit + `0.60` Intent).
