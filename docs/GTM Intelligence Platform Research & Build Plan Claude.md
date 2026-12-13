# GTM Intelligence Platform: Research & Build Plan

*Prepared 11 Oct 2026. Free-tier terms change often and sources disagree with each other. Anything marked ⚠ must be re-checked on the vendor's own pricing page before you build on it.*

## 1. Reality check: what the research changed

Five findings reshape the original idea before any design work.

1. **ZoomInfo cannot be an integration.** ZoomInfo Lite (free) gives roughly 10 contact credits a month (25 in Community Edition), a Chrome extension and a HubSpot integration, but no API. API access is a separate enterprise product; buyer reports put it around $50,000 a year. The most you can offer is "import a CSV the user exported from their own ZoomInfo account."
2. **Lusha's free plan has no API.** Free is about 40 credits a month (some sources say 70) ⚠. The API starts on Pro per Lusha's pricing page, although its credit docs mention Premium and Scale ⚠. Lusha's MCP server works on any plan including Free, but that is a chat integration, not something a backend pipeline can lean on.
3. **Apollo is the one large database with API access on a free account.** Apollo states that every plan includes API access. People and company *search* does not consume credits; *enrichment* (emails, phones) does. Free credit amounts differ wildly between sources, from 900 a year to 100 a month ⚠, and free accounts reportedly need a work email address.
4. **Brave Search API no longer fits your "no card" rule.** Brave removed its free tier in February 2026. It now gives $5 of monthly credit (about 1,000 queries) but requires a card to activate, and overages bill with no cap.
5. **Google Custom Search JSON API is a dead end.** It is closed to new customers and is discontinued on 1 January 2027. Google points to Vertex AI Search, which only covers sites you define (up to 50 domains), not the open web.

**Net effect:** your search layer should be Tavily, Serper and Exa (all no-card free tiers) plus Firecrawl's own search, behind one adapter interface so any provider can be swapped. Brave can be an *optional* adapter for users who add their own key. Google drops out entirely.

## 2. Provider reality table

| Provider | Free tier (no card) | API on free? | Role in the platform |
| --- | --- | --- | --- |
| Apollo | Permanent free plan; credit count varies by source ⚠ | Yes; search free, enrich costs credits | Primary people/company database |
| Hunter | 50 credits/month | Yes, limited | Email finder and verifier, domain search |
| Lusha | \~40 credits/month ⚠ | No (Pro and up) | Optional BYOK adapter for paying users only |
| ZoomInfo | Lite, \~10 credits/month | No (enterprise only) | CSV import only |
| People Data Labs | Reported \~1,000 free records/month ⚠ | Yes | Candidate fallback enrichment; verify terms |
| Snov.io, Prospeo, Skrapp | \~50 to 100 credits/month, varies ⚠ | Mostly paid | Optional adapters |
| Firecrawl | 1,000 credits/month, 2 concurrent requests; one source says one-time, not monthly ⚠ | Yes | Scrape, crawl, map, search; open source, so self-hostable |
| Tavily | 1,000 credits/month | Yes | News and web discovery, content extraction |
| Serper | 2,500 queries, one-time | Yes | Google-style SERPs, cheap when paid |
| Exa | Signup credit plus small monthly credit ⚠ | Yes | Semantic company/lookalike search |
| Brave | None (card needed for $5/month credit) | Card required | Optional BYOK adapter |
| Google CSE JSON | Closed to new customers | n/a | Do not use |

A market census in September 2026 found none of 37 B2B data vendors stating a card is required, but the free allowances are small (median around 40 emails a month). Free tiers are for *prototyping and per-user keys*, not for running a shared service.

## 3. The decisive architecture choice: bring your own keys (BYOK)

A free Apollo or Hunter account is a *single person's* allowance. If every user of your platform shares one free key, it is empty within minutes, and pooling many users onto one free account is very likely against the vendors' terms (check each vendor's API terms; I could not confirm the exact wording).

**Recommendation:** each user (or workspace) connects their own free accounts, and the platform runs on *their* credits.

- Users paste an API key for Apollo, Hunter, Tavily, Firecrawl and so on in a Settings page.
- Keys are encrypted at rest (envelope encryption; KMS or libsodium) and decrypted only inside backend workers.
- Your own shared keys cover only the cheap, safe work (tech detection, DNS) and a small demo allowance.
- This also makes the "free, no card" promise honest: every user starts at zero cost.

## 4. Product scope

**MVP (what to build first)**

- Lookup by **domain, company name, email, or person name + company**. All inputs resolve to a canonical company domain.
- **Company profile:** firmographics, key contacts (via Apollo/Hunter), tech stack, recent news and signals, each with source and timestamp.
- **ICP setup:** the user describes what they sell, who buys it, and which signals matter.
- **Fit score, intent score and confidence** per company, with a plain-language explanation and links to evidence.
- Saved lists and CSV export.

**Phase 2 and later**

- Lead discovery from Apollo search filters, saved as recurring searches.
- **Monitors:** re-check a list weekly and alert on new signals (funding, hiring, tech change).
- Outcome tracking (won/lost) to calibrate scoring.
- CRM push (HubSpot first) and outreach drafts.

**Out of scope on purpose:** scraping LinkedIn (against its terms and legally risky), guessing personal emails, and bulk cold-email sending.

## 5. System architecture

```
Browser
  -> Next.js app (UI + /api route handlers acting as the BFF proxy)
       -> Backend API (separate service, private network)
            -> Postgres (data) + Redis (queue, cache, rate limits)
            -> Workers (BullMQ jobs)
                 -> Provider adapters (Apollo, Hunter, ...)
                 -> Search adapters (Tavily, Serper, Exa, Firecrawl, ...)
                 -> Scraper + tech detector
                 -> LLM extraction + scoring
```

### Next.js as proxy (BFF)

- The browser only ever talks to Next.js route handlers. The backend URL and service credentials never reach the client.
- Next.js authenticates the session, then calls the backend with a **short-lived signed service token** carrying user and workspace IDs. The backend trusts that token, not the browser.
- Enrichment takes seconds to minutes, and serverless hosts enforce request timeouts. Use a **job pattern**: `POST /api/lookups` returns a job ID immediately; the UI follows progress through **Server-Sent Events** (stream proxied by a route handler) or short polling.
- Keep the proxy thin: validation, auth, rate limiting and pass-through. Business logic belongs in the backend.

### Backend

- **TypeScript end to end** (Fastify or NestJS) so request/response types are shared with the Next.js app. If you later want Python for ML work, add it as a worker rather than rewriting.
- **Postgres** as the source of truth; **Redis + BullMQ** for queues and caching. Add `pgvector` later if you want semantic search over collected signals.
- **Adapters:** every provider implements one interface, for example `findCompany(domain)`, `findContacts(domain, filters)`, `enrichPerson(input)`, and returns data in your normalized schema along with its cost in credits.
- A **credit budgeter** tracks each user's remaining allowance per provider and refuses to start a step that cannot finish.

## 6. Data model (core tables)

- `workspaces`, `users`, `provider_credentials` (encrypted key, provider, last verified)
- `companies` (unique canonical domain, name, industry, size band, location, description)
- `people` (company, name, title, seniority, profile URL) and `contact_points` (email or phone, verification status, source, fetched\_at)
- `signals` (company, type, title, summary, source URL, published\_at, extracted JSON, content hash)
- `tech_detections` (company, technology, category, evidence type, first\_seen, last\_seen)
- `icp_profiles` (what the user sells, target roles, industries, size, geography, weighted signal rules)
- `scores` (company, icp, fit, intent, confidence, breakdown JSON, scoring version, computed\_at)
- `jobs` (type, status, input, cost in credits, errors) and `monitors` (list, schedule, last run)

**Provenance on everything:** every field stores *where it came from and when*. This is what makes results trustworthy, lets you expire stale data, and supports deletion requests.

## 7. Lookup pipeline

1. **Normalize input.** Email to domain (ignore free providers like gmail.com), URL to registrable domain, name to a domain via search.
2. **Check cache.** Reuse anything fresher than its TTL (firmographics \~30 days, contacts \~14 days, news \~1 day, tech stack \~14 days).
3. **Free internal checks (no credits):** DNS records, HTTP fetch of the homepage, tech detection, careers-page discovery.
4. **Provider waterfall, cheapest first:** Apollo search (free) then Apollo enrichment (credits) then Hunter for missing emails, then optional BYOK providers. Stop as soon as the needed fields are filled.
5. **Web discovery:** run signal queries through the search adapters, scrape the 3 to 5 most relevant pages with Firecrawl.
6. **LLM extraction** into strict JSON schemas (below), then deduplicate.
7. **Score** and store with an explanation.

Each stage emits progress events so the UI can fill in sections as they finish instead of blocking on the slowest source.

## 8. News and signals engine

**Queries per company** (templates, run in parallel): funding or investment, new hires and leadership changes, product launches, partnerships and acquisitions, expansion or new office, layoffs or restructuring, plus the user's own pain-point keywords.

**Sources, all low or no cost:**

- Search adapters (Tavily, Serper, Exa, Firecrawl search) with freshness filters.
- The company's own pages via Firecrawl: careers, blog, press, changelog, pricing.
- Free structured sources worth testing: GDELT (global news index), SEC EDGAR for US-listed firms, Hacker News search, GitHub API for engineering-led companies. Google News RSS is unofficial and can break, so use it only as a fallback.

**Processing:**

1. Canonicalize URLs and drop duplicates (content hash).
2. Fetch the page text; ignore anything older than the freshness window.
3. LLM extracts `{type, entity, date, summary, evidence_quote_location}`; reject output that does not validate against the schema.
4. Treat all scraped text as **untrusted data**: it may contain prompt-injection instructions. Never let it change tool calls or scoring rules.

**Budget math (rough estimate).** A deep profile costs about 1 Firecrawl search (2 credits) plus 5 page scrapes (5 credits), so roughly 7 credits. A free 1,000-credit account covers about 140 profiles a month. Tavily at about 6 basic searches per company gives about 160. Caching and BYOK are therefore not optional.

## 9. Intent scoring

**Be honest about what it can be.** Free data cannot *prove* a company will buy. What you can produce is an **evidence-backed estimate** that shows its work. True behavioral intent data (topics a company's staff are actively researching) comes from paid providers such as Bombora and is not available on free tiers, so your intent score will be built from *public* signals.

**Three separate outputs:**

- **Fit (0 to 100):** how well the company matches the user's ICP (industry, size, geography, tech present or absent, presence of target roles).
- **Intent (0 to 100):** how many timely, relevant signals exist.
- **Confidence (0 to 100):** how much of the data is verified and recent.

**Method:** gate on Fit, then rank by Intent. Each signal contributes `weight × 0.5^(age ÷ half-life)`, summed, capped and normalized.

| Signal | Example evidence | Starting weight | Half-life |
| --- | --- | --- | --- |
| Hiring in the buyer's function | Open roles on careers page | +25 | 30 days |
| Funding round | News, press release | +20 | 90 days |
| New leader in buying function | News, announcement | +20 | 60 days |
| Relevant tech change | Tech diff between scans | +15 | 90 days |
| Product launch or expansion | Blog, news | +10 | 45 days |
| Pain keywords in public content | Site, job posts | +10 | 60 days |
| Layoffs, freeze, acquisition | News | -15 | 60 days |

These weights are **starting guesses**, not facts. Store them per ICP, version the scoring logic, and replace them with learned weights (simple logistic regression) once users log won/lost outcomes.

**Rules:**

- The LLM *extracts and classifies* evidence; **deterministic code computes the score.** This keeps scores explainable and stable.
- Every score shows its top contributing signals with source links and dates.
- Show Confidence next to the score so thin data never looks like a strong signal.

## 10. Technology and platform detection

This answers "which platforms does a lead use?" Layer these methods, cheapest first:

1. **HTTP fingerprinting:** response headers, cookies, meta tags, script and asset URLs, and HTML patterns matched against a rule set. Wappalyzer went commercial and closed-source, but community forks of its fingerprints and ports in Go and Python exist; check each project's licence and last update before adopting ⚠.
2. **DNS analysis:** MX records reveal Google Workspace or Microsoft 365; SPF/TXT records often name email and marketing senders (HubSpot, Salesforce, SendGrid, Mailchimp); CNAMEs and subdomains such as `help.` or `status.` reveal support and status tools.
3. **Careers pages and job posts:** these state tools in plain language ("experience with Snowflake, Salesforce"), which often reveals backend and internal tools that page scans cannot see.
4. **Headless rendering (Playwright)** only for JavaScript-heavy sites, because it is slower and costlier.

**Limits to tell users plainly:** backend systems, internal tools and anything behind a login are mostly invisible. Paid databases (BuiltWith, Wappalyzer API at roughly $450 to $995 a month in 2026 comparisons) crawl far wider than you can. Show detections with an evidence type and a confidence level, and keep `first_seen` / `last_seen` so you can alert on *changes*.

## 11. Security, legal and compliance

- **SSRF protection:** you fetch user-supplied domains, so block private IP ranges, localhost, cloud metadata addresses and redirects to them; resolve DNS yourself and pin the IP.
- **Secrets:** provider keys encrypted, never logged, never returned to the browser after saving; scoped per workspace.
- **Scraping etiquette:** respect robots.txt, rate-limit per domain, identify your user agent, avoid sites whose terms forbid automated access.
- **Personal data:** contact details are personal data under GDPR (EU/UK) and India's Digital Personal Data Protection Act. Store only what the lookup needs, record source and date, offer deletion, and keep a lawful-basis note. Get legal advice before launching commercially.
- **Outreach laws** (CAN-SPAM, GDPR/PECR, India's rules) apply to any email feature; keep sending out of the MVP.
- **Abuse controls:** per-user rate limits, credit budgets, and audit logs.

## 12. Roadmap (solo developer, about 10 weeks)

| Phase | Weeks | Deliverable | Done when |
| --- | --- | --- | --- |
| 0. Foundations | 1 | Monorepo, auth, Postgres/Redis, Next.js proxy with signed service tokens, job + SSE skeleton | A fake job streams progress to the UI |
| 1. Company lookup | 2 to 3 | Domain normalization, DNS + HTTP tech detection, Apollo BYOK adapter, company profile page | Entering a domain shows firmographics, tech stack, contacts |
| 2. Search layer | 4 | Tavily/Serper/Exa/Firecrawl adapters, credit budgeter, caching | Same query served from cache; budget stops over-spend |
| 3. Signals | 5 to 6 | Query templates, scraping, LLM extraction schemas, dedupe, signals timeline | Company page shows dated, sourced news and hiring signals |
| 4. ICP and scoring | 7 to 8 | ICP wizard, Fit/Intent/Confidence, explanation panel | Scores reproduce exactly from stored evidence |
| 5. Automation | 9 | Saved searches, weekly monitors, change alerts, CSV export | A monitor emails a diff without manual action |
| 6. Hardening | 10 | SSRF tests, rate limits, error handling, docs, deletion flow | Security checklist passes |

**Testing:** build a golden set of 30 to 50 companies with known facts and check extraction and detection accuracy after each phase.

## 13. Risks and open questions

- **Vendor terms and prices move.** Several numbers above conflict between sources; the adapter pattern limits the damage.
- **Data coverage differs by region.** Apollo and similar databases skew toward US/EU companies; check coverage for the markets your users sell into.
- **Free credits cap throughput.** Expect a few hundred profiles per user per month; be explicit about that in the product.
- **LLM cost and drift.** Cache extractions and version your prompts and schemas.
- **Decisions you need to make:** Who is the user (founders, SDR teams, agencies)? Which markets? Is this a personal tool, a portfolio project, or a product to sell? The answers change how much compliance and multi-tenancy work is worth doing now.

## 14. Suggested next steps

1. Create free accounts on Apollo, Hunter, Tavily and Firecrawl; test each API with one real company and note actual credit costs.
2. Run a tech-detection spike on 20 domains to measure accuracy before committing to a method.
3. Write the adapter interface and normalized schema first; everything else plugs into them.
4. Scaffold the Next.js proxy + backend with the job/SSE pattern.
5. Decide the target user, then write the first ICP example by hand and score 10 companies manually, so you know what "good" looks like before automating it.

## Sources consulted

- Apollo API and pricing: apollo.io/lp/api, docs.apollo.io (MCP server docs), zeliq.com and costbench.com Apollo pricing pages
- ZoomInfo Lite and API: pipeline.zoominfo.com/sales/how-much-does-zoominfo-cost, salesgear.io/blog/zoominfo-pricing, emelia.io ZoomInfo pricing
- Lusha plans and API: reply.io/blog/lusha-api, zeliq.com/blog/lusha-pricing, landbase.com Lusha pricing
- Brave changes: implicator.ai (free tier removal), apidog.com Brave key guide
- Google CSE shutdown: you.com/resources/google-cse-alternative, octoparse.com Google API guide
- Firecrawl pricing: syncgtm.com/blog/firecrawl-review-2026, tinyfish.ai Firecrawl pricing, fastcrw.com (one-time-grant claim)
- Free search APIs: parallel.ai/articles/best-free-web-search-api
- Free B2B data census: cleanlist.ai/blog/2026-09-01-b2b-data-free-tier-census
- Tech detection: prospeo.io BuiltWith vs Wappalyzer, bloomberry.com Wappalyzer alternatives
