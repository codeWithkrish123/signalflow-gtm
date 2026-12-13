# SignalFlow GTM — Lead Discovery & Intent Intelligence Platform

SignalFlow GTM is an autonomous Go-To-Market search and lead intelligence platform built according to the **Claude Architectural Blueprint** with **Node.js & TypeScript end-to-end**.

It allows users to define the service they sell, enter any domain or company, and receive a research-backed dossier featuring verified contacts, zero-cost technographics, real-time news & trigger events, and a deterministic 3-pillar intent score with mathematical half-life time decay.

---

## 🌟 Key Architectural Features

1. **100% No-Card / Free Provider Pipeline**:
   - **Apollo.io**: Contact search & stakeholder identification (free tier API).
   - **Hunter.io**: Domain email search, syntax pattern discovery, and deliverability verification (free tier API).
   - **Tavily Search**: Real-time news, PR, funding, and growth trigger event discovery (1,000 free searches/mo, no credit card required).
   - **Firecrawl**: Deep markdown extraction of `/careers` and `/about` pages (1,000 free credits, no credit card required).

2. **Zero-Cost Native Technographics**:
   - **DNS Probing**: Native MX, TXT/SPF, and CNAME lookups revealing Google Workspace, Microsoft 365, HubSpot, Zendesk, SendGrid, Mailgun, and Klaviyo at $0 cost and 0 API credits.
   - **HTTP & Script Tag Fingerprinting**: SSRF-protected scanning of live response headers and HTML script tags for Shopify, Stripe, Next.js, GA4, Segment, and Intercom.
   - **Careers NLP Extraction**: Detects internal tools (Salesforce, Snowflake, AWS) from active job posts that are never visible on public HTML.

3. **Deterministic 3-Pillar Intent Scoring with Half-Life Time Decay**:
   - **ICP Fit Score (0–100%)**: Evaluates industry, size, target roles, and required tech.
   - **Buying Intent Score (0–100%)**: Calculates decayed trigger points using exponential half-life decay:
     $$\text{Decayed Weight} = \text{Base Weight} \times 0.5^{(\text{age} / \text{half-life})}$$
   - **Data Confidence Score (0–100%)**: Measures email verification ratio, direct vs inferred tech observations, and source freshness.
   - **Priority Score**: `(ICP Fit × 0.40) + (Buying Intent × 0.60)`.
   - **Auto-Generated Evidence-Grounded Pitch**: Cold outreach email tailored to discovered signals and tech stack.

4. **Bring Your Own Keys (BYOK)**:
   - Users can connect their own free Apollo, Hunter, Tavily, and Firecrawl API keys in the Settings modal.
   - Runs in full demonstration mode if keys are not provided.

5. **Decoupled Architecture with Next.js BFF Proxy**:
   - **Frontend**: Next.js 14 App Router, Tailwind CSS, Lucide icons.
   - **BFF Proxy (`/api/proxy/[...path]`)**: Proxies requests, hides backend URLs, and forwards **Server-Sent Events (SSE)** for live 5-step animation streaming.
   - **Backend**: Fastify / Node.js TypeScript modular service on port 4000.

---

## 📁 Repository Structure

```
├── apps/
│   ├── backend/             # Fastify Node.js TypeScript API (Port 4000)
│   │   └── src/
│   │       ├── services/    # DNS, HTTP fingerprinter, Apollo, Hunter, Tavily, Firecrawl
│   │       ├── routes/      # Enrichment & SSE routes (/v1/enrich, /v1/jobs/:id/stream)
│   │       └── index.ts     # Fastify server entrypoint
│   └── web/                 # Next.js 14 Frontend (Port 3000)
│       ├── app/
│       │   ├── api/proxy/   # BFF Route Handler (SSE streaming pass-through)
│       │   └── page.tsx     # Search console & live dossier view
│       └── components/      # Navbar, SearchHero, ProgressStepper, DossierView, SettingsModal
└── packages/
    └── shared/              # Shared Zod schemas, TypeScript types, and scoring engine
```

---

## 🚀 Quick Start (Localhost Self-Hosted BYOK)

### 1. Install Dependencies & Build Shared Types
```bash
npm install
npm run build --workspace=@signalflow/shared
```

### 2. Configure Your Local Environment (`keys/app.env` is gitignored)
```bash
cp .env.example keys/app.env
```
Fill in `DATABASE_URL` (PostgreSQL on port `5433` or Neon URL) and either:
- **Direct BYOK Mode (`LLM_RUNTIME_MODE=direct_byok`):** No Docker Guilds required — enter your own OpenRouter / OpenAI / Gemini key + Tavily/Hunter keys directly in the **Settings** modal.
- **Full Guilds Docker Mode (`GUILDS_INTEGRATION_ENABLED=true`):** Start `apps/guilds` via `docker compose up -d` and configure your LLM provider at `http://127.0.0.1:8080`.

### 3. Verify Environment Preflight
```bash
npm run doctor
```

### 4. Start Backend (`:4001`) & Next.js Frontend (`:3000`)
```bash
npm run dev --workspace=@signalflow/backend
npm run dev --workspace=@signalflow/web
```

Open [http://localhost:3000](http://localhost:3000), open **Settings** to save your BYOK keys (encrypted in PostgreSQL), onboard your company, approve an ICP draft, run natural-language prospect searches, and compare buyer readiness.

---

## ☁️ Zero-Budget Public Cloud Deployment (Cloudflare + Render/Oracle + Neon)

1. **PostgreSQL (`$0/mo` — Neon Free Tier):** Copy your Neon connection string (`?sslmode=require`) into `DATABASE_URL`.
2. **Backend (`$0/mo` — Render Free via `render.yaml` or Oracle Always-Free ARM VM):** Set `AUTH_MODE=required`, `BYOK_STRICT_ISOLATION=true`, `LLM_RUNTIME_MODE=direct_byok` (or `guilds` on Docker VM), `AUTH_JWT_SECRET`, `CREDENTIALS_MASTER_KEY`, and `ALLOWED_ORIGINS`.
   - Visitors create isolated accounts and bring their own encrypted LLM + enrichment keys (`$0` API cost to the host owner).
3. **Frontend (`$0/mo` — Cloudflare Workers via `@opennextjs/cloudflare`):** Deploy `apps/web` with `BACKEND_API_URL` pointing at your hosted backend URL and get a free `https://<app>.workers.dev` domain with automatic SSL.

## Guilds research issue

See [`ISSUE_IS_MAIN.md`](./ISSUE_IS_MAIN.md) for the documented issue, request
and provider flow, findings, implemented fixes, verification, and remaining
reliability work for fresh Guilds agent results in the UI.
