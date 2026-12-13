# SignalFlow GTM — Guilds.run Multi-Agent Integration Guide

This document details the architecture, configuration, operation, and licensing considerations for integrating **[Guilds.run](https://www.guilds.run/)** into the **SignalFlow GTM Intelligence Platform**.

---

## 1. Executive Summary & Separation of Concerns

### What Guilds.run Does
Guilds.run is a multi-agent orchestration and control-plane environment. It manages:
- **Autonomous Agent Team Collaboration**: Directing conversations between specialized roles (Scout, Researcher, Contact Finder, Evidence Reviewer).
- **Execution Observability & Tracing**: Storing append-only logs of every model prompt, conversation step, and tool dispatch.
- **Workflow Sandbox & Isolation**: Running agent loops inside controlled environments without direct access to production secrets or databases.

### What Remains the Responsibility of the GTM Backend
The SignalFlow GTM backend retains full ownership of:
- **Source of Truth**: Company records, contacts, verified email statuses, and raw technographics remain persisted and governed inside GTM.
- **Credential & Secret Isolation**: API keys for Apollo, Hunter, Tavily, and Firecrawl are kept strictly inside the GTM backend and are **never** shared with or exposed to language models or external agent prompts.
- **Deterministic Intent & Fit Scoring**: Final ICP Fit, Buying Intent (with half-life time decay), and Confidence scores are computed deterministically by GTM algorithms—not hallucinated by language models.
- **SSRF & Security Enforcement**: Preventing agents from requesting private IP addresses (`127.0.0.1`, `169.254.169.254`, VPC CIDRs) or processing prompt injections.
- **Usage Budgets & Rate Limits**: Enforcing query quotas per research run to prevent unbounded billing loops.

---

## 2. Integration Architecture & Data Flow

```text
+-------------------------------------------------------------------------------+
|                             Next.js 14 Frontend                               |
|               (Single Account Recon / Side-by-Side Comparison)                |
+---------------------------------------+---------------------------------------+
                                        | (HTTP / SSE Proxy)
                                        v
+-------------------------------------------------------------------------------+
|                            SignalFlow GTM Backend                             |
|                           (Fastify on Port 4001)                              |
+-------------------------------------------------------------------------------+
       |                                                    ^
       | Research Dispatch                                  | Authorized Tool
       v                                                    | Queries (MCP)
+-------------------------------+             +-------------+-------------------+
|        GuildsAdapter          |             |       GtmMcpServer              |
| (Typed Orchestrator Boundary) |             |  (Model Context Protocol SDK)   |
|   - Four tracked agent runs   |             |  - 13 Authorized GTM Tools      |
|   - Rate-limit budget caps    |             |  - Bearer Token Auth Guard      |
|   - Fallback to Native Engine |             |  - Workspace Scoping            |
+---------------+---------------+             +-------------+-------------------+
                |                                           ^
                | Per-agent HTTP run endpoints              | SSE Transport
                v                                           | (/mcp/sse)
+-----------------------------------------------------------+-------------------+
|                        Guilds.run Control Plane                               |
|                      (External Docker on Port 8080)                           |
|                                                                               |
|   [GTM Scout] <---> [Company Researcher] <---> [Lead Finder] <---> [Reviewer] |
|        |                     |                       |                 |      |
|   (Plans Scope)       (Tech & News)           (Verified Leads)   (Audits Proof)
+-------------------------------------------------------------------------------+
```

### End-to-End Execution Sequence
1. **Initiation**: The user inputs a company domain (e.g. `octaviaflow.com` or `stripe.com`) in the frontend.
2. **Dispatch**: The Next.js BFF forwards the request to `POST /v1/enrich`.
3. **Orchestration**:
   - The provider-backed GTM enrichment job starts independently and remains the source of structured dossier fields.
   - When `GUILDS_INTEGRATION_ENABLED=true`, `GuildsAdapter` resolves the exact `gtm-research-guild` (or configured Guild ID) and requires all four named agents. It never falls back to the first guild or agent.
   - The adapter runs `gtm-scout` first, then `firmographic-analyst` and `buying-signal-tracker` concurrently, then passes their bounded responses to `dossier-architect`.
   - Each run's ID, state, response, and failure is tracked in the job. Guilds generation errors (including provider quota errors) are shown as errors; they are not replaced by sample responses. The aggregate may finish as `completed`, `partial`, `failed`, or `unavailable`.
   - Prompts require fresh GTM tool calls and prohibit treating saved Guild notes or earlier run content as current evidence. Guilds narrative output is still labeled as unverified until its cited sources are checked.
   - If remote Guilds execution is disabled or fails, the native provider-backed job remains available and the UI reports Guilds' actual unavailable/error status.
4. **Agent Tool Execution**: Agents in Guilds call authorized GTM tools via Model Context Protocol (`/mcp/sse`).
5. **Validation**: All claims, sources, and links pass through `EvidenceValidator` for SSRF protection and prompt-injection scrubbing.
6. **Scoring**: `calculateDossierScores()` deterministically calculates ICP fit, buying intent, and confidence.
7. **Presentation**: The frontend renders the provider-backed intelligence dossier and, separately, each actual Guilds agent's run state and response. Guilds narrative output is not treated as verified structured evidence.

### Guilds Responses and Company Profile Sources

The My Company profile starts four individual runs in the configured `gtm-research-guild`: Scout first, then the firmographic and buying-signal specialists in parallel, then Dossier Architect. The profile response is saved immediately with the live run state; each agent response/status is persisted to the portfolio as that run completes. The My Company UI refreshes the saved portfolio while runs are active and renders individual results as they are persisted. It does not rely on group-chat message sequence polling. Each agent receives its own bounded polling window, so a slow role does not consume the time budget for later roles. If that window expires, the backend continues reconciling the remote run for a second bounded window, and the UI stays in its active state while this happens. A local polling timeout is distinct from a Guilds API/model error.

If Guilds rejects a new agent run with HTTP 409 because the agent is already busy, the adapter checks that agent's recent run history and adopts a run only when its user prompt names the same company. It then reads the final assistant answer after that prompt; when the answer points to a report saved in that Guild's files, the report contents are used as the displayed response. Older unrelated runs are not substituted. The UI shows the individual final results rather than repeating the aggregate transcript.

The profile also presents Apollo contacts and firmographics, search results from Tavily or the Serper fallback, and observed technologies from DNS, HTTP, and Firecrawl. Missing provider data remains unreported rather than being replaced with estimated headquarters, employee counts, or industry. ICP and product/pain suggestions are explicitly labeled as inferred strategy suggestions, not verified company facts.

For prospect research, the four roles above are dispatched as individual Guilds runs. The Scout runs first, the two specialist roles run in parallel, and the Dossier Architect receives their outputs for synthesis. This endpoint returns a job ID before either provider enrichment or Guilds research finishes; poll `GET /v1/jobs/:jobId` for both the provider-backed dossier and the nested `guildsRun.agents` results. Jobs are currently held in process memory, so restarting the backend loses active and completed job state.

---

## 3. The 4 Specialized GTM Agents

The initial research team is defined in [`guilds/gtm-research-guild.json`](file:///e:/GTM/guilds/gtm-research-guild.json):

| Agent Name | Primary Responsibility | Authorized GTM MCP Tools |
| :--- | :--- | :--- |
| **GTM Scout** | Interprets query, defines target ICP parameters, plans research steps | `search_companies`, `get_company_profile`, `get_research_job_status`, `get_provider_usage_budget` |
| **Company Intelligence Researcher** | Probes website, DNS technographics, news, funding, and career stack | `get_company_profile`, `research_company`, `search_company_news`, `get_company_buying_signals`, `get_technology_observations` |
| **Decision-Maker Finder** | Discovers executive buyers (CTO, CEO, VP Eng) and verifies deliverable emails | `search_decision_makers`, `find_business_email`, `verify_business_email`, `get_contact_profile` |
| **Evidence Reviewer** | Adversarial auditor: verifies URLs, dates, facts vs inferences; rejects unproven claims | `get_company_evidence`, `verify_business_email`, `get_provider_usage_budget` |

---

## 4. The 13 GTM MCP Tools Reference

The GTM MCP server implements `@modelcontextprotocol/sdk` and exposes the following tools:

### Company Research
1. `search_companies(query: string, limit?: number)`: Resolves company domain and basic firmographics.
2. `get_company_profile(domain: string)`: Retrieves normalized company profile (name, size, industry, HQ, description).
3. `research_company(domain: string, serviceOffering?: string)`: Triggers comprehensive multi-source analysis.
4. `get_company_evidence(domain: string)`: Returns validated evidence items with SSRF and freshness verification.

### Lead Discovery
5. `search_decision_makers(domain: string, roles?: string[], limit?: number)`: Discovers stakeholders matching ICP roles.
6. `find_business_email(domain: string, fullName: string)`: Queries verified email for a stakeholder.
7. `verify_business_email(email: string)`: Checks syntax, domain MX record status, and deliverability.
8. `get_contact_profile(domain: string, contactIdOrName: string)`: Returns complete contact profile and verified contact points.

### Signals & Technographics
9. `search_company_news(domain: string, companyName?: string, query?: string)`: Real-time search for PR, funding, and news.
10. `get_company_buying_signals(domain: string)`: Calculates time-decayed buying intent signals with half-life formula.
11. `get_technology_observations(domain: string)`: Direct zero-cost DNS and web inspection for installed software.

### Operational Controls
12. `get_research_job_status(jobId: string)`: Checks asynchronous enrichment job step and terminal state.
13. `get_provider_usage_budget()`: Returns rate limit health, active providers, and remaining credit allocation.

---

## 5. Configuration & Environment Variables

Add these settings to your `keys/app.env` or `.env`:

```env
# ------------------------------------------------------------------------------
# Core Settings
# ------------------------------------------------------------------------------
PORT=4001
BACKEND_API_URL=http://127.0.0.1:4001

# ------------------------------------------------------------------------------
# Guilds.run Multi-Agent Orchestration
# ------------------------------------------------------------------------------
# Set to 'true' to delegate research execution to an external Guilds instance
GUILDS_INTEGRATION_ENABLED=false

# Guilds control-plane base URL
GUILDS_BASE_URL=http://127.0.0.1:8080
# Optional exact Guild ID; otherwise the exact name gtm-research-guild is required
GUILDS_GUILD_ID=
# Guilds user identity
GUILDS_USER_ID=user_operator

# SSE endpoint where Guilds connects to GTM
GUILDS_MCP_URL=http://127.0.0.1:4001/mcp/sse

# Bearer token for authenticating Guilds connectors against GTM MCP
# Leave empty in local development to allow unauthenticated dev access
GUILDS_MCP_AUTH_TOKEN=your-secure-mcp-token-here

# Per-request timeout for Guilds API calls (ms)
GUILDS_REQUEST_TIMEOUT_MS=30000
# Maximum time to poll each agent run (ms)
GUILDS_RUN_TIMEOUT_MS=600000
# Continue reconciling runs after their local polling window expires (ms)
GUILDS_RUN_MONITOR_TIMEOUT_MS=1800000

# Hard limit on tool queries per research run to prevent runaway agent loops
GUILDS_MAX_BUDGET_PER_RUN_CREDITS=100
```

---

## 6. How to Run & Connect Locally

### Step 1: Start the GTM Platform
From the repository root:
```bash
# Terminal 1: Start Backend (Port 4001)
npm run dev --workspace=@signalflow/backend

# Terminal 2: Start Frontend (Port 3000)
npm run dev --workspace=@signalflow/web
```

### Step 2: Verify MCP Server Discovery
Test the MCP discovery endpoint via curl:
```bash
curl http://127.0.0.1:4001/mcp
```
**Expected Response**:
```json
{
  "name": "SignalFlow GTM MCP Server",
  "protocolVersion": "2024-11-05",
  "status": "active",
  "transports": {
    "sse": "/mcp/sse",
    "messages": "/mcp/messages"
  },
  "authRequired": false
}
```

### Step 3: Run Guilds.run (Docker)
In a separate directory, clone and run Guilds.run per official instructions:
```bash
git clone https://github.com/CigaleAI/guilds.git
cd guilds
./setup.sh
docker compose up --detach --wait
```
Open the Guilds Studio at `http://127.0.0.1:8080`.

### Step 4: Register GTM MCP in Guilds.run Studio
1. In Guilds Studio, click **Connectors** → **Add Custom Connector**.
2. Select **Model Context Protocol (MCP)** with **SSE Transport**.
3. Set the endpoint to:
   ```text
   http://host.docker.internal:4001/mcp/sse
   ```
   *(Note: Use `host.docker.internal` so the Docker container can reach your host machine's port 4001).*
4. If `GUILDS_MCP_AUTH_TOKEN` is set, enter it under **Bearer Token**.
5. Click **Verify Connection**. All 13 GTM tools will be discovered.
6. Under **Guilds**, import the recipe located at:
   ```text
   e:/GTM/guilds/gtm-research-guild.json
   ```

---

## 7. Running the Automated Test Suite

We have provided a comprehensive test suite in `apps/backend/src/test/gtmMcpIntegration.test.ts` verifying:
- MCP Tool Declarations & Input Schemas
- SSRF Loopback & Cloud Metadata Protection
- Prompt Injection Sanitization
- Provenance & Evidence Normalization
- Deduplication of Repeated Claims
- Deterministic Time-Decayed Intent Scoring
- Native Fallback Stability
- Multi-Account Comparison Ranks

Run the test suite with:
```bash
npm run test --workspace=@signalflow/backend
```

---

## 8. Security, Cost Controls & Guardrails

1. **SSRF Guardrails**:
   `EvidenceValidator` rejects any source URL resolving to:
   - Loopback: `127.0.0.1`, `localhost`, `::1`
   - Cloud metadata: `169.254.169.254`, `metadata.google.internal`
   - Private subnets: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`
2. **Prompt Injection Defense**:
   Excerpts and claims containing adversarial directives (`ignore previous instructions`, `system prompt`, `<script>`, `DROP TABLE`) are rejected.
3. **Budget Caps**:
   `queryCounter` in `gtmMcpServer.ts` enforces `GUILDS_MAX_BUDGET_PER_RUN_CREDITS` (default 100 queries) to prevent infinite agent recursion.
4. **Read-Only Tools**:
   All 13 tools are strictly informational. External email sending or destructive writes are disabled.

---

## 9. Legal & Licensing Review (AGPL-3.0 Considerations)

- **Guilds.run Core License**: The open-source repository `CigaleAI/guilds` is licensed under **GNU Affero General Public License v3.0 (AGPL-3.0-only)**.
- **Architectural Safeguard**:
  To protect SignalFlow GTM's proprietary codebase and commercial deployment:
  1. **No Code Copying**: Zero lines of Guilds.run source code have been copied into this repository.
  2. **Clean Network Boundary**: Integration occurs strictly over standardized, network-based protocols (Model Context Protocol over HTTP/SSE).
  3. **Independent Operation**: SignalFlow GTM functions 100% autonomously without Guilds.run present.
  4. **Recommendation**: If deploying Guilds.run commercially, keep it hosted as a separate, unmodified microservice behind network firewalls, or evaluate the hosted commercial edition of Guilds.run.
