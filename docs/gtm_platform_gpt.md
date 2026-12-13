# GTM Intelligence Platform — Product Requirements & Engineering Blueprint

**Working product name:** SignalFlow GTM  
**Product category:** GTM Intelligence, Lead Discovery, Company Research & Automation  
**Primary objective:** Find relevant prospects, gather verifiable information from multiple sources, identify buying signals, and help users prioritize leads with explainable intelligence.

---

## 1. Product vision

Build a single platform where a user defines the service they sell, searches for a company or person, and receives a research-backed lead profile with contact information, firmographic data, recent business developments, observable technology usage, potential pain points, and a transparent buying-intent assessment.

The product should have five connected capabilities:

1. Lead Discovery Engine
2. Multi-source Enrichment Engine
3. Company Research & News Engine
4. Buying Intent & ICP Scoring Engine
5. Automation & Monitoring Engine

### Example use case

Suppose the user sells AI-powered customer support automation to e-commerce companies.

They enter:

- **Company domain:** `example-store.com`
- **Service offered:** AI customer support automation
- **Target market:** E-commerce businesses
- **Ideal company size:** 50–500 employees
- **Target decision-makers:** Head of Customer Experience, COO, VP of Operations

The system searches the available data providers, researches the company's website, finds relevant news and job postings, identifies observable technology, and connects the evidence to the service being sold.

The resulting report could look like:

- Company fit: 86/100
- Buying intent: 72/100
- Data confidence: 84/100
- Relevant signals: Hiring customer support staff, recent international expansion, and evidence of an existing e-commerce platform
- Recommended approach: Discuss reducing customer-support workload during expansion

These numbers are illustrative, not measured results. In the actual product, every score must come from collected evidence, configured scoring rules, and documented data quality.

**Important:** A company can be an excellent ICP match without actively buying. Fit, intent, and confidence must therefore be separate measurements.

---

## 2. Product modules

### Module A — Universal Lead Search

Support these search modes:

| Search input | Expected result |
|---|---|
| Company domain | Resolve the company and build its profile |
| Company name | Find likely company matches and ask the user to choose if ambiguous |
| Work email | Resolve the domain and identify the associated person when supported by authorized data sources |
| Person name + company | Search for a matching professional |
| Job title + industry + geography | Discover matching prospects through available provider APIs |
| Natural-language query | Convert the request into structured search filters |
| Technology criteria | Find companies with relevant observable technology signals where the data provider supports it |

Examples:

- `Find SaaS companies in the US hiring AI engineers`
- `Find Shopify stores that may need better customer support automation`
- `Research acme.com and its recent growth`
- `Find CTOs at fintech startups with 50–200 employees`

Normalize domains, remove URL paths and tracking parameters, normalize email addresses, and resolve aliases before starting enrichment.

A personal email address should not automatically be mapped to a workplace without corroborating evidence. Similarly, a domain match alone must not establish a person's identity.

### Module B — Company and Contact Enrichment

Collect information in categories rather than treating every provider response as an undifferentiated block of JSON.

**Company information**
- Company name, website, description, industry and headquarters
- Employee count and company size range
- Known locations and operating regions
- Public funding and acquisition information when available
- Leadership and publicly listed decision-makers
- Products, services and target market
- Careers page and active job openings
- Publicly announced expansion, product launches and partnerships

**Contact information**
- Name and professional title
- Current company and role
- Public professional biography
- Business email, where supplied by a permitted provider
- Verification status, verification date and source
- Public professional profiles, where access and use are permitted

**Data quality requirements**
- Preserve provider provenance.
- Deduplicate records across providers.
- Record when every field was obtained and last verified.
- Distinguish unknown values from confirmed negative results.
- Flag conflicting information instead of silently selecting an arbitrary value.
- Do not treat an email address as verified merely because its syntax is valid.

### Module C — Company Research and News Intelligence

This is a core differentiator. The user should not have to open twenty browser tabs to understand a prospect.

Research the company's official website, newsroom, blog, product pages, careers pages, public announcements, reputable news coverage, and applicable public business records.

Classify discovered signals into:

| Signal category | Examples | Potential relevance |
|---|---|---|
| Funding and finances | Funding round, public investment announcement | Potential change in budget or growth priorities |
| Hiring | Relevant engineering, operations or sales positions | Possible investment in a particular capability |
| Expansion | New geography, office, market or business unit | Possible new requirements or operational complexity |
| Technology change | Observable migration, new integration or public implementation announcement | Compatibility, replacement or integration opportunity |
| Product launches | New product, customer segment or service | New operational requirements |
| Procurement | Public RFP, tender or vendor search | Direct evidence of an active purchasing process |
| Leadership changes | New CTO, CRO, COO or other relevant executive | Possible change in strategic priorities |
| Business challenges | Publicly documented operational or customer-experience issues | Potential problem–solution relevance |

The engine should distinguish between a general company development and a signal that actually relates to the user's product.

For each item, store:

- Signal category
- Event summary
- Source URL
- Publisher or originating organization
- Publication date, when available
- Collection date
- Relevant excerpt or supporting evidence
- Confidence and relevance assessment
- Whether it is a direct observation or an inference

The AI research assistant must generate its report from retrieved evidence, not from its prior knowledge alone.

### Module D — Technology Intelligence

The platform should answer two different questions:

1. What technologies can be observed on this company's public website?
2. What business platforms does the company appear to use internally?

These questions require different evidence and confidence levels.

**Observable website technology**

Potential sources include:
- HTML and JavaScript asset inspection
- Public response headers
- DNS and CDN information
- Recognizable analytics, chat and marketing scripts
- Permitted technology-intelligence APIs
- Public technology references in job postings and engineering blogs

Examples of potentially observable technologies include Shopify, WordPress, Next.js, Cloudflare, analytics tools and customer-chat widgets.

**Likely internal technology**

Internal CRM, ERP, cloud, sales engagement or data systems may not be visible on the public website. Evidence may instead come from job descriptions, public engineering articles, vendor case studies or explicit implementation announcements.

Never claim that a company uses Salesforce, HubSpot, AWS or another internal system just because that claim is plausible.

Each technology observation should contain:

- Technology name and category
- Evidence source
- Observed or inferred status
- Confidence level
- Last-seen date
- Detection method

Use terms such as **Observed**, **Strong evidence**, **Possible**, and **Unknown**. A public website fingerprint does not establish what systems the whole company uses.

### Module E — Buying Intent and Lead Prioritization

Build an explainable scoring engine, not an AI-generated number with no supporting logic.

Maintain three distinct scores:

**1. ICP Fit Score**

Measures alignment with the customer's target market. Consider industry, company size, region, business model, and relevant decision-maker roles.

**2. Buying Intent Score**

Measures the strength and relevance of buying signals, including procurement activity, relevant company initiatives, hiring, growth events, and technology changes.

**3. Data Confidence Score**

Measures the quality, freshness, consistency and source reliability of the underlying information.

A separate prioritization score can combine fit and intent:

`Priority Score = 0.40 × ICP Fit + 0.60 × Buying Intent`

These weights are starting defaults and must be configurable. Data confidence should remain separately visible rather than being hidden inside the buying-intent score.

#### Suggested signal weighting

| Signal | Initial weighting guidance |
|---|---|
| Active public RFP or explicit search for the relevant solution | Very strong |
| Public announcement of a relevant implementation or vendor replacement | Very strong |
| Recent business development that directly creates the relevant need | Strong |
| Relevant hiring indicating investment in the target capability | Moderate |
| Funding or expansion without a direct connection to the service | Weak to moderate |
| General company news with no identifiable business relevance | Very weak |

Use configurable recency decay so an old event contributes less than a recent one. Deduplicate multiple articles about the same event before scoring.

A deterministic, rule-based score should be the initial implementation. An LLM can classify the relevance of evidence, but should not be the sole authority for the final score.

Every score must answer:

- Why did this lead receive this score?
- Which specific signals increased the score?
- What sources support those signals?
- How recent is the evidence?
- What is uncertain or missing?
- What should the user investigate next?

Do not label a prospect as “ready to buy” without direct evidence of an active buying process. A score predicts prioritization, not certainty about future purchasing behavior.

---

## 3. External data-source strategy

The system should use a provider-adapter architecture so that no individual vendor becomes a single point of failure.

### First-wave integrations

| Provider or source | Intended use | Integration decision |
|---|---|---|
| Apollo | Company/contact discovery and enrichment | First-wave candidate; test actual free-account endpoint permissions, credits and work-email requirements |
| Lusha | Business contact and company enrichment | First-wave candidate; verify API access and credit use on the selected account |
| Firecrawl | Search, crawl, scrape and extract public website information | Primary public-web research connector |
| GDELT | Public news and event discovery | Free news discovery source |
| BuiltWith | Technology category and historical-index hints | Optional supplementary technology source |
| ZoomInfo | Additional professional and company data | Future optional connector; confirm commercial/API access before planning implementation |
| Brave Search API | Additional web and news discovery | Optional future connector, not required for the no-card MVP |
| Google Search | Search ecosystem and relevant indexed pages | Do not make the deprecated Custom Search JSON API a new dependency |
| Official company feeds and newsrooms | Company announcements and first-party evidence | Prioritize as research sources |

### Free-tier realities checked on October 11, 2026

**Apollo:** Its official API documentation says most endpoints are available across accounts, but certain people and organization search, enrichment and retrieval endpoints require a work email address on free accounts. The available data and rate limits depend on endpoint and plan. Sources: [Apollo API documentation](https://docs.apollo.io/reference/apollo-api), [API rate limits](https://docs.apollo.io/reference/rate-limits).

**Lusha:** Its published free plan provides up to 40 monthly credits, and its official site advertises a no-card free tier. Its API documentation and account permissions must be checked before committing to an endpoint. Sources: [Lusha pricing](https://www.lusha.com/pricing/), [Lusha official site](https://www.lusha.com/).

**Firecrawl:** The documented free plan provides 1,000 monthly credits without requiring a card. It supports scraping, crawling, mapping, search and extraction, with endpoint-specific limits. Stop credit-consuming jobs when the allowance is exhausted. Sources: [Firecrawl billing documentation](https://github.com/firecrawl/firecrawl-docs/blob/main/billing.mdx), [Firecrawl pricing](https://www.firecrawl.dev/pricing).

**GDELT:** Its public data and APIs are free and include news-related research capabilities. It is a good initial source for discovering relevant articles, but results still need relevance filtering, date validation and deduplication. Source: [GDELT data and API resources](https://gdeltproject.org/data.html).

**BuiltWith:** Its documented free API is limited to one request per second and provides technology group/category counts and indexing dates. Do not treat it as equivalent to a full technology-intelligence subscription. Source: [BuiltWith Free API](https://api.builtwith.com/free-api).

**Brave Search API:** Its monthly $5 credit requires payment-card verification. Exclude it from the mandatory no-card stack. Source: [Brave API billing FAQ](https://api-dashboard.search.brave.com/documentation/resources/help-feedback).

**Google Custom Search JSON API:** Google states that the API is closed to new customers and that existing customers must transition by January 1, 2027. Do not build the new platform around this API. Source: [Google Custom Search JSON API status](https://developers.google.com/custom-search/v1/overview).

**ZoomInfo:** A public, self-serve, no-card API tier could not be verified in this research. Treat ZoomInfo as a potential paid or separately authorized connector until its current access terms are confirmed. Do not automate its website UI as a workaround for unavailable API access.

These free allowances are suitable for prototyping and limited usage. They do not guarantee that the providers permit resale, unrestricted caching, bulk extraction or redistribution of their data.

---

## 4. Provider architecture: avoid hard dependencies

Implement a common connector contract for every provider.

Conceptual interface:

```ts
interface LeadDataProvider {
  name: string;

  capabilities: {
    companySearch: boolean;
    peopleSearch: boolean;
    companyEnrichment: boolean;
    personEnrichment: boolean;
    newsSearch: boolean;
  };

  searchCompanies(input: CompanySearchInput): Promise<ProviderResult>;
  searchPeople?(input: PeopleSearchInput): Promise<ProviderResult>;
  enrichCompany?(input: CompanyInput): Promise<ProviderResult>;
  enrichPerson?(input: PersonInput): Promise<ProviderResult>;
}
```

The exact interface should reflect the actual capabilities of each vendor; unsupported endpoints should be absent or explicitly disabled.

Every adapter should normalize its output into the platform's internal schema while preserving the original provider, provider record identifier and attribution.

### Enrichment waterfall

1. Check the internal database for recent, sufficiently complete results.
2. Resolve the company using its domain and available first-party information.
3. Search permitted public sources.
4. Query one eligible contact/company provider.
5. Query another provider only when important fields remain missing and the user's budget or credit allowance permits it.
6. Deduplicate and reconcile conflicting values.
7. Score the lead and save a research report with evidence.

This approach prevents the system from consuming every available credit on every search.

Do not automatically retry expensive requests indefinitely. Implement provider rate limits, exponential backoff, circuit breakers, timeouts, idempotency and per-workspace usage budgets.

Provider failures should degrade gracefully. A failed Lusha request, for example, should not prevent the company research report from being generated from already available sources.

---

## 5. Proposed technical architecture

Use separate frontend, backend and background-worker processes.

### Frontend

- Next.js App Router
- TypeScript
- Tailwind CSS
- A component library such as shadcn/ui
- Zod for form and request validation
- Server-side authenticated access to protected features

The frontend contains search forms, result tables, company reports, evidence panels, filters, saved leads, workflow configuration and provider status.

### Next.js API proxy / Backend-for-Frontend

Use Next.js Route Handlers as a thin **Backend-for-Frontend (BFF)** layer.

Example flow:

`Browser → Next.js Route Handler → Backend API → Database / Providers`

The proxy should:
- Authenticate the user and identify the workspace
- Validate input and apply appropriate authorization checks
- Forward requests using a private backend service credential
- Normalize frontend-facing errors
- Enforce request limits and control long-running jobs
- Never expose provider API keys or internal service secrets

Do not put the entire enrichment engine inside Next.js proxy routes. Business logic, crawling, orchestration and scoring belong in the dedicated backend.

### Backend

Recommended implementation: **TypeScript + Fastify or NestJS**.

Use Fastify for a relatively lean service. NestJS is a reasonable choice if you expect multiple modules, workers and developers to maintain the system.

Suggested backend modules:

- Authentication and Workspace
- Search and Query Parsing
- Company Resolution
- Contact and Company Enrichment
- Provider Integrations
- Web Research
- News and Signal Classification
- Technology Intelligence
- ICP and Buying Intent Scoring
- Automation and Scheduling
- Export and Audit Logs

### Background workers

Use Redis + BullMQ or a comparable job queue.

Heavy tasks should run asynchronously:

- Web crawling and extraction
- Multi-provider enrichment
- News monitoring
- Technology detection
- Lead scoring
- Scheduled refreshes
- Batch imports and exports

The API should return a job ID and status for long-running requests rather than keeping the HTTP connection open for the entire research process.

### Storage and infrastructure

- **PostgreSQL:** organizations, contacts, evidence, scores, workflows and user data
- **Redis:** queues, locks, throttling and short-lived caches
- **Object storage:** optional storage for permissible documents and research artifacts
- **pgvector:** optional future addition for semantic retrieval across saved research
- **Docker:** local development and deployment consistency
- **Structured logging and monitoring:** job failures, provider errors, latency and usage
- **Secrets manager or encrypted environment configuration:** API keys and service credentials

Start with a modular monolith and a separate worker process. Avoid introducing microservices unless measured scaling or independent deployment requirements justify them.

---

## 6. Core data model

Create a normalized schema that can handle multiple sources and preserve evidence.

### `organizations`

- `id`
- `name`
- `primary_domain`
- `description`
- `industry`
- `employee_range`
- `country`
- `headquarters`
- `website_url`
- `created_at`
- `updated_at`

### `people`

- `id`
- `full_name`
- `current_title`
- `organization_id`
- `professional_profile_url`
- `created_at`
- `updated_at`

Contact fields should have appropriate provenance, access controls and retention rules.

### `contact_points`

- `id`
- `person_id`
- `type`
- `value`
- `verification_status`
- `source_id`
- `observed_at`
- `last_verified_at`

### `source_records`

- `id`
- `organization_id`
- `person_id`
- `provider_name`
- `provider_record_id`
- `source_url`
- `retrieved_at`
- `license_or_usage_category`
- `raw_record_reference`

Keep normalized fields separate from provider-specific data.

### `evidence_items`

- `id`
- `organization_id`
- `person_id`
- `evidence_type`
- `title`
- `summary`
- `source_url`
- `publisher`
- `published_at`
- `observed_at`
- `relevance_score`
- `confidence_score`
- `expires_at`

### `technology_observations`

- `id`
- `organization_id`
- `technology_name`
- `technology_category`
- `observation_type`
- `evidence_url`
- `confidence`
- `last_seen_at`

### `lead_scores`

- `id`
- `organization_id`
- `icp_fit_score`
- `buying_intent_score`
- `data_confidence_score`
- `priority_score`
- `scoring_version`
- `calculated_at`

### `workflow_runs`

Track workflow definition, status, retry count, start/end times, execution logs and related records.

### `provider_usage`

Track provider, workspace, endpoint, requests, credits consumed when available, error type, latency and remaining budget when known.

### `suppression_records` and `audit_events`

Support opt-outs, deleted/blocked records, administrative changes and important automation activity.

Avoid storing a full copy of every page indefinitely. Keep only what is needed and permitted under the relevant data and provider terms.

---

## 7. Initial API specification

These are proposed routes, not existing implemented endpoints.

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/v1/search` | Natural-language or structured prospect search |
| `POST` | `/v1/search/domain` | Search and resolve a company from its domain |
| `POST` | `/v1/search/email` | Resolve a business email and linked organization |
| `POST` | `/v1/research/company` | Start comprehensive company research |
| `GET` | `/v1/jobs/:jobId` | Retrieve research/enrichment job status |
| `GET` | `/v1/organizations/:id` | Retrieve normalized company details |
| `GET` | `/v1/organizations/:id/evidence` | Return cited company evidence |
| `POST` | `/v1/organizations/:id/score` | Recalculate scores using the active model |
| `GET` | `/v1/leads` | Search and filter saved leads |
| `POST` | `/v1/leads/import` | Import a permitted CSV |
| `POST` | `/v1/workflows` | Create a research/monitoring workflow |
| `POST` | `/v1/workflows/:id/run` | Manually execute a workflow |
| `GET` | `/v1/providers/status` | Report connector availability and known limits |
| `GET` | `/health` | Service health check |

All endpoints must enforce workspace-level access controls. Use pagination, stable response contracts, request IDs, validation, documented error codes and per-workspace rate limits.

---

## 8. End-to-end workflow

The complete processing flow should work as follows:

1. **User configures the offer.** The user specifies what they sell, who benefits, target company characteristics and relevant buying triggers.
2. **User submits a search.** The query may contain a domain, email address, company name or natural-language criteria.
3. **Input normalization runs.** Validate the input, identify the domain and detect ambiguous companies.
4. **Cache and database are checked.** Reuse sufficiently recent results when permitted.
5. **Data collection starts.** Execute eligible provider searches and public-web research within configured budgets.
6. **Company research runs.** Collect first-party facts, relevant public articles, job postings, technology observations and public business announcements.
7. **Records are reconciled.** Resolve duplicates and field-level conflicts.
8. **Evidence is stored.** Keep the source, dates, observations and reliability information.
9. **Scoring is calculated.** Compute separate fit, intent and confidence scores.
10. **AI writes the account brief.** Generate a concise, evidence-grounded explanation and suggested sales approach.
11. **The UI updates.** Show the completed report, sources, missing fields, signal timeline and next actions.
12. **Optional automation runs.** Refresh tracked accounts, alert users when new signals appear and update lead lists.

Website content is untrusted input. Isolate it from system instructions, prevent prompt injection from influencing privileged operations, and never allow a crawled page to authorize tool calls or trigger external actions.

---

## 9. User interface plan

Keep the first version focused and functional.

### Screen 1 — Search workspace

A universal search bar with input modes for company, domain, person, email and natural-language prospect criteria.

Include filters, saved searches and a provider-usage indicator.

### Screen 2 — Lead results

Show:

- Company/person
- Industry and employee range
- Job title, when available
- ICP fit
- Buying intent
- Data confidence
- Number of recent relevant signals
- Last researched date

Allow users to filter, sort, save and export selected records.

### Screen 3 — Company intelligence report

Use a tabbed or section-based account view:

- Overview
- People and decision-makers
- News and business developments
- Technology observations
- Buying signals
- Evidence and source links
- Score explanation
- Recommended next action

The most important feature is a traceable connection between each important statement and its evidence.

### Screen 4 — Automation

Let the user define a monitoring workflow:

- Target company or saved segment
- Search criteria
- Providers permitted for the workflow
- Maximum records and credit budget
- Refresh frequency
- Alert conditions
- Destination for results
- Pause, resume and run-now controls

Show execution history and actionable error messages.

---

## 10. Automation strategy

Initially, automate research and monitoring rather than uncontrolled outbound messaging.

### Workflows to implement first

**New account discovery:** Search a saved segment and add eligible matches to a review list.

**Signal monitoring:** Recheck saved companies and create an event when a relevant new article, job posting or business announcement appears.

**Lead enrichment:** Complete missing company/contact fields within a user-defined budget.

**Score-change alerts:** Notify the user when a new, meaningful signal materially changes a company's buying-intent score.

**Account brief generation:** Create a research brief before the user contacts a prospect.

**Export workflow:** Export selected, eligible records to CSV. Add CRM integrations after the core data model and provider permissions are stable.

All scheduled jobs need idempotency, deduplication, retry limits, backoff, cancellation, execution logs and tenant isolation.

Require human approval before the initial system sends prospecting emails or initiates other external actions. Outbound automation should be a separate milestone with compliance controls.

---

## 11. Security, privacy and compliance

This is a product requirement, not a feature to postpone.

- Use authorized APIs and comply with provider-specific terms and quotas.
- Do not scrape logged-in interfaces or use unofficial workarounds to bypass paid access, credit limits or other access controls.
- Apply domain allowlists where appropriate and block requests to localhost, private network ranges, cloud metadata endpoints and other internal resources to prevent SSRF.
- Validate every external URL and protect against DNS rebinding and redirect-based abuse.
- Encrypt credentials and limit who can view or modify provider configuration.
- Apply row-level authorization or equivalent workspace isolation to saved leads and reports.
- Maintain data-source provenance, retention rules and deletion workflows.
- Provide suppression and opt-out handling where required.
- Establish a lawful basis and appropriate notices for personal-data processing.
- Do not treat publicly accessible personal information as automatically unrestricted for marketing use.
- Review relevant laws for the target jurisdiction before launching prospecting or outbound messaging.

For reference, the US FTC states that CAN-SPAM applies to commercial email, including business-to-business messages: [FTC CAN-SPAM compliance guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business).

For the UK, the ICO explains that the rules differ between corporate subscribers and individuals, and that data-protection requirements can still apply when processing a business contact's personal data: [ICO B2B marketing guidance](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/).

For India, review the applicable Digital Personal Data Protection Act and the rules and commencement provisions in force for your processing activities: [MeitY — Acts and Policies](https://www.meity.gov.in/documents/act-and-policies).

This blueprint is an engineering plan, not a legal opinion. Before launch, review the intended data collection, source licenses, processing roles and outbound workflows for the countries being targeted.

---

## 12. Implementation roadmap

### Phase 0 — Product definition and provider verification

**Deliverables**
- Choose one initial customer segment.
- Document the service being sold and the ICP fields.
- Create provider accounts and verify actual API access.
- Record credit limits, required account type, retention conditions and relevant commercial restrictions.
- Test real responses for company search, person search and contact enrichment.
- Select the first two or three providers.

**Exit condition:** The chosen connectors return permitted, useful data using actual API credentials—not screenshots or assumptions.

### Phase 1 — Foundation

**Deliverables**
- Repository structure and environment configuration
- Next.js UI
- Authenticated Next.js BFF
- Backend API
- PostgreSQL schema and migrations
- Redis and worker queue
- Logging, health checks and job status tracking

**Exit condition:** The frontend can submit a request, the backend can process it asynchronously, and the UI can retrieve the final result.

### Phase 2 — Search and enrichment

**Deliverables**
- Domain and email normalization
- Company resolution
- Provider adapter interface
- First provider integrations
- Field-level provenance
- Deduplication and conflict handling
- Cache and provider budget controls

**Exit condition:** A domain query returns a normalized company record, provider attribution and clearly represented missing fields.

### Phase 3 — Web research and news

**Deliverables**
- Firecrawl integration
- Company website crawling rules
- GDELT or other eligible news-discovery connector
- Official news and careers page discovery
- Event classification and source deduplication
- Publication dates, collection dates and evidence links
- AI-generated research brief

**Exit condition:** Each reported business development can be traced to a source, and unsupported facts are excluded or flagged as uncertain.

### Phase 4 — Buying intent and technology signals

**Deliverables**
- Configurable ICP scoring
- Signal taxonomy and scoring weights
- Time-decay and duplicate-event suppression
- Separate confidence score
- Public technology detection
- Score explanations and research recommendations

**Exit condition:** Scores are reproducible, explainable and demonstrably tied to evidence.

### Phase 5 — Automation and production hardening

**Deliverables**
- Scheduled monitoring
- Saved searches and lists
- Score-change alerts
- CSV export
- Per-workspace budgets
- Retry and circuit-breaker policies
- Security and privacy tests
- Operational dashboards and audit events

**Exit condition:** Workflows complete predictably, errors remain visible, budgets are enforced and users can cancel or pause work.

A focused MVP could be planned over approximately four weeks of concentrated development, but the actual schedule depends on team size, provider access, and the scope of the UI. Validate integrations early because external account permissions are a critical dependency.

---

## 13. Testing and acceptance criteria

Before calling the MVP production-ready, verify the following.

### Data accuracy
- Domain and company-name resolution are tested against known examples.
- Conflicting source data is flagged.
- Verified email status is represented accurately.
- Every important news claim includes a source URL and dates where available.
- Unsupported technology claims are not shown as confirmed facts.

### Scoring quality
- Fit and intent remain separate.
- Duplicate articles do not inflate intent.
- Old signals contribute less than relevant recent signals.
- Every score has an explanation.
- Test the ranking against a manually reviewed sample of companies and real outcomes when available.

### Backend reliability
- Provider timeouts do not fail the entire workflow.
- Retries are bounded and do not cause duplicate writes.
- Credit exhaustion stops the relevant connector cleanly.
- Tenant data stays isolated.
- Long-running jobs expose progress and terminal status.

### Security and compliance
- Provider secrets never reach the browser.
- Malicious URLs cannot access internal network resources.
- Webpage instructions cannot trigger privileged actions.
- Deletion and suppression behavior is tested.
- Relevant provider restrictions and outreach requirements are documented.

### Initial product metrics
Measure:
- Company resolution success rate
- Percentage of profiles with usable supporting evidence
- Contact-field completeness and verification quality
- Research latency
- Cost and credits consumed per completed report
- Duplicate rate
- Provider failure rate
- User acceptance of suggested priority rankings
- Qualified-lead rate and conversion outcomes, where available

Do not claim that a particular score or integration improves sales conversion until the platform's actual usage data supports it.

---

## 14. What not to build in the first release

To keep the project deliverable and reliable, defer:

- A proprietary database attempting to replicate the entire ZoomInfo or Apollo dataset
- Unrestricted bulk scraping
- Unofficial LinkedIn scraping
- Automated mass email and messaging
- Numerous CRM integrations
- Complex multi-agent frameworks
- Vector databases before there is a clear retrieval need
- Unsupported claims about internal technology stacks
- Automated buying predictions without evaluation data

Start with a small, trustworthy research workflow rather than many loosely connected agents.

## 15. Recommended initial product scope

The first release should support the following complete journey:

1. A user configures their service and ideal customer profile.
2. They search for a company using its domain.
3. The system enriches the company using eligible providers and public sources.
4. It gathers relevant news, job postings and observable technology signals.
5. It builds an evidence-linked company brief.
6. It calculates ICP fit, buying intent and data confidence separately.
7. The user reviews, saves and exports the lead.
8. The user can monitor the company for new signals.

Once this workflow is accurate and dependable, add person discovery, broader natural-language prospect search, workflow scheduling, additional providers and CRM connectivity.

## 16. Final architectural decision

Use the following as the starting implementation:

**Frontend:** Next.js + TypeScript  
**Proxy/BFF:** Next.js Route Handlers  
**Backend:** Fastify or NestJS + TypeScript  
**Database:** PostgreSQL  
**Queue and cache:** Redis + BullMQ  
**Web research:** Firecrawl  
**Contact enrichment:** Apollo and/or Lusha, after verifying account-specific API permissions  
**News discovery:** GDELT plus relevant first-party company sources  
**Technology intelligence:** Public website detection plus permitted BuiltWith or other provider access  
**Scoring:** Explainable, deterministic rules with configurable weights  
**Automation:** Scheduled background workflows with budgets, retries and audit logs  
**Deployment:** Separate frontend, backend and worker deployments with controlled service authentication

**Product principle:** Every meaningful lead recommendation should explain why the company may be a suitable customer, what evidence supports that conclusion, how recent the evidence is, and what remains uncertain.

That is the foundation of a useful GTM intelligence platform—not just another tool that collects contact details.