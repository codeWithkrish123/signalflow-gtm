# SignalFlow GTM — Autonomous Multi-Agent B2B Lead & Buying-Intent Engine

[![Live App](https://img.shields.io/badge/Live_Demo-signalflow--gtm.onrender.com-2563EB?style=flat-square)](https://signalflow-gtm.onrender.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald?style=flat-square)](./LICENSE)
[![Stack: Next.js + Fastify + PostgreSQL](https://img.shields.io/badge/Stack-Next.js_14_%7C_Fastify_4_%7C_PostgreSQL_16-0F172A?style=flat-square)](./docs/ARCHITECTURE.md)

**SignalFlow GTM** helps founders, GTM engineers, and B2B sales teams figure out **who wants to buy right now, why they need your product today, and who to contact**—without spending hours manually tab-switching across Google, LinkedIn, careers pages, and news feeds.

Instead of asking a single LLM prompt to hallucinate leads, SignalFlow GTM coordinates **4 specialized AI agents** backed by live DNS/HTTP/ATS checks, search/enrichment APIs, strict evidence validation, and a **deterministic exponential half-life scoring engine**—with **isolated encrypted BYOK (Bring Your Own Key)** support so everyone can run their own keys cleanly.

> **Try Live**: [https://signalflow-gtm.onrender.com](https://signalflow-gtm.onrender.com) *(Free tier backend wakes in ~30–50s on the first idle request)*  
> **Architecture Deep Dive**: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)

---

## How SignalFlow GTM Works

```mermaid
flowchart LR
    U["User Browser"] -->|"Same-Origin HTTPS + SSE"| WEB["Next.js 14 Frontend + BFF Proxy"]
    WEB -->|"Server-to-Server Proxy"| API["Fastify 4 API (:4001)"]
    API -->|"AES-256-GCM BYOK Vault & Auth"| DB["PostgreSQL 16 (16 Tables)"]

    API -->|"Zero-Cost DNS/HTTP/ATS + APIs"| DATA["Tavily / Serper / Firecrawl / Apollo / Hunter"]
    API -->|"Cloud: direct_byok"| LLM["Personal BYOK LLM (OpenRouter / OpenAI / Gemini)"]
    API -.->|"Optional Local: guilds"| GUILDS["Guilds.run Docker (:8080) + 13 MCP Tools"]

    LLM --> PIPELINE
    GUILDS -.-> PIPELINE

    subgraph PIPELINE["4-Agent Guild Team (gtm-research-guild)"]
      direction TB
      A1["1. firmographic-analyst — Profiles company, products & stack with URLs"]
      A2["2. buying-signal-tracker — Audits real Apollo/Hunter contacts & ATS hiring intent"]
      A3["3. dossier-architect — Verifies claims, filters SSRF/injections & deduplicates"]
      A4["4. gtm-scout — Builds ICP strategy, parses NL queries & drafts outreach"]
      A1 --> A2 --> A3 --> A4
    end

    PIPELINE --> SCORE["Deterministic 3-Pillar + Half-Life Decay Scoring"]
```

### The 4 Specialized Agents (`gtm-research-guild`)
| Agent Role | Title | What It Does | Hard Guardrail |
| :--- | :--- | :--- | :--- |
| **`firmographic-analyst`** | Company Intelligence Researcher | Extracts company profile, offerings, tech stack, and dated `FACT` vs `INFERENCE` claims. | Grounded strictly in fetched site/DNS/HTTP/Tavily/Apollo facts. |
| **`buying-signal-tracker`** | Decision-Maker Finder | Evaluates stakeholder roles, email statuses, and public ATS hiring signals. | Zero invented names or guessed emails when provider APIs return none. |
| **`dossier-architect`** | Evidence Reviewer | Audits every claim against source URLs, detects contradictions, and strips weak/unsafe text. | Enforces SSRF URL checks (`EvidenceValidator`) and injection filtering. |
| **`gtm-scout`** | Scout & ICP Strategist | Converts verified company dossiers into Draft ICPs, parses search prompts, and writes grounded outreach. | Draft ICPs wait in `PENDING_APPROVAL` for explicit human sign-off. |

### Key Capabilities
- **Zero-Cost Native Signals ($0 API cost)**: DNS probing (`MX`, `TXT/SPF`, `CNAME`), SSRF-safe HTTP/HTML fingerprinting, and ATS job-board scraping (Greenhouse, Lever, Ashby, Workable).
- **BYOK Enrichment Connectors**: Connect **OpenRouter**, **OpenAI**, or **Google Gemini** + **Tavily**, **Serper.dev**, **Firecrawl**, **Apollo.io**, and **Hunter.io**. Keys are validated before saving and encrypted per workspace with **AES-256-GCM**.
- **Deterministic 3-Pillar Scoring (`v1.0-halflife`)**:
  - **ICP Fit (`0–100`)**: Weighted industry (`35%`), size (`25%`), tech stack (`20%`), and target buyer role (`20%`) fit.
  - **Buying Intent (`0–100`)**: Exponential half-life decay formula $\text{Score} = \text{weight} \times 0.5^{(\text{age} / \text{halfLife})}$ prioritizing fresh hiring, funding, leadership, and tech changes.
  - **Data Confidence (`0–100`)**: Verifies email ratio, direct tech probes, and signal diversity before computing `Priority Score = 0.40 * Fit + 0.60 * Intent`.
- **Dual Runtime Architecture**: Runs cleanly in **Direct BYOK Mode** (zero extra containers needed after cloning!) or **Local Guilds.run Mode** (`:8080` + 13 MCP tools via `/mcp/sse`).

---

## Quick Start (Clone & Run Locally in 3 Minutes)

### Prerequisites
- **Node.js 20+** and **npm 10+**
- **PostgreSQL 14+** (local Docker container on port `5433`, local Postgres, or a free [Neon](https://neon.tech) PostgreSQL URL)

### 1. Clone, Install & Build Shared Types
```bash
git clone https://github.com/codeWithkrish123/signalflow-gtm.git
cd signalflow-gtm
npm install
npm run build --workspace=@signalflow/shared
```

### 2. Start PostgreSQL (Skip if using Neon or existing Postgres)
```bash
docker run -d --name signalflow-postgres \
  -e POSTGRES_USER=agent_platform \
  -e POSTGRES_PASSWORD=agent_pass \
  -e POSTGRES_DB=agent_platform \
  -p 5433:5432 postgres:16
```

### 3. Configure Environment (`keys/app.env` is gitignored)
**macOS / Linux (Bash):**
```bash
cp .env.example keys/app.env
```
**Windows (PowerShell):**
```powershell
Copy-Item .env.example keys\app.env
```

Edit `keys/app.env`:
- Set `DATABASE_URL=postgresql://agent_platform:agent_pass@127.0.0.1:5433/agent_platform` *(or your Neon `?sslmode=require` URL)*.
- For zero-extra-container local usage, set **`LLM_RUNTIME_MODE=direct_byok`** and keep `GUILDS_INTEGRATION_ENABLED=false` (you can paste your OpenRouter/OpenAI/Gemini + Tavily/Hunter keys directly in the UI **Settings** modal!).
- Leave `AUTH_MODE=optional-local` for zero-friction single-user local development, or set `AUTH_MODE=required` + `BYOK_STRICT_ISOLATION=true` + 32+ char secrets to test multi-tenant cloud auth locally.

### 4. Verify Setup & Launch
```bash
npm run doctor
npm run dev --workspace=@signalflow/backend
```
In a second terminal:
```bash
npm run dev --workspace=@signalflow/web
```
Open **[http://localhost:3000](http://localhost:3000)** *(Backend API runs on port **`4001`** — tables migrate automatically from `apps/backend/src/db/schema.sql` on first boot)*.

> **Running Tests**: Once PostgreSQL is running at `DATABASE_URL`, run `npm test --workspace=@signalflow/backend` to execute the 44-test backend security, workflow, BYOK vault, and scoring verification suite.

---

## Repository Layout

```text
├── apps/
│   ├── backend/             # Fastify 4 TypeScript API (Port 4001), DB repositories, BYOK Vault, 4-Agent Orchestration & MCP
│   └── web/                 # Next.js 14 App Router UI (Port 3000), BFF SSE Proxy & Cloudflare OpenNext config
├── packages/
│   └── shared/              # Shared Zod contracts & deterministic 3-pillar half-life scoring engine
├── guilds/                  # Declarative 4-agent team recipe (gtm-research-guild.json)
├── docs/                    # Architecture guide (ARCHITECTURE.md) & integration specs
├── scripts/                 # Preflight environment check (npm run doctor)
├── render.yaml              # Render Blueprint deployment config for production backend
└── .env.example             # Environment configuration template (copy to keys/app.env)
```

---

## Multi-Tenant Cloud Deployment (`$0` Free Tier Friendly)

SignalFlow GTM ships ready for isolated multi-user public hosting where visitors create accounts and bring their own encrypted API keys:
1. **PostgreSQL (Neon)**: Create a Postgres 16 database and pass `?sslmode=require` as `DATABASE_URL` (`schema.sql` auto-migrates on boot).
2. **Backend (Render via [`render.yaml`](./render.yaml))**: Deploy `@signalflow/backend` with `NODE_ENV=production`, `AUTH_MODE=required`, `BYOK_STRICT_ISOLATION=true`, `LLM_RUNTIME_MODE=direct_byok`, `AUTH_JWT_SECRET`, `CREDENTIALS_MASTER_KEY`, and `ALLOWED_ORIGINS`.
3. **Frontend (Render Node Web Service or Cloudflare Workers via `@opennextjs/cloudflare`)**: Point `BACKEND_API_URL` at your backend URL (`apps/web/wrangler.toml` and `apps/web/open-next.config.ts` are pre-configured).

---

## License

Licensed under the [MIT License](./LICENSE).
