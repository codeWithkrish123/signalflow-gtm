# Main Issue: Fresh Guilds Research Results in the UI

This file records the discussion and implementation findings about missing or
unhelpful Guilds agent results in SignalFlow GTM.

## User-visible problem

- Guilds.run can show a completed agent run or a detailed research report, while
  SignalFlow's My Company or Agent Workspace view still shows no useful response,
  an incomplete status, or process narration.
- The four roles are `gtm-scout`, `firmographic-analyst`,
  `buying-signal-tracker`, and `dossier-architect`.
- A Guilds agent marked `idle` in the Guilds interface is not proof that a
  particular research run succeeded. The run itself, its messages, errors, and
  any report file must be inspected.

## How requests and providers work

1. The UI sends the research request to SignalFlow's backend.
2. The backend starts provider-backed enrichment and, when enabled, dispatches
   the four Guilds agent runs.
3. Guilds executes the agents using the model provider configured in Guilds.
   OpenRouter may be that provider, but the UI does not call OpenRouter directly.
4. Agents can use authorized SignalFlow GTM tools. Those tools access the
   backend-configured data providers and observations, such as Apollo, search,
   Firecrawl, DNS, and HTTP checks.
5. SignalFlow persists My Company Guilds updates and the UI refreshes the
   backend state. Prospect job tracking is currently in backend process memory.

The model provider and company-data providers are separate dependencies.
Provider quotas, missing configuration, unavailable tools, and agent execution
errors must be reported as failures or missing data—not converted into invented
company facts.

## Findings from the reported Octaviaflow case

- The Guilds response shown by the user contained a detailed technical audit and
  said the full report had been saved to a Guild file.
- A previously shared portfolio snapshot showed a completed Scout response,
  `firmographic-analyst` failing with HTTP 409, `buying-signal-tracker` active,
  and `dossier-architect` pending. That snapshot was not a completed four-agent
  result.
- The SignalFlow adapter originally read assistant messages only. If an agent
  saved its useful report to a Guild file and its chat response merely pointed
  to that file, the UI did not receive the report contents.
- The adapter also treated a busy-agent HTTP 409 as a direct failure, even when
  a relevant company run might already exist.
- The UI showed the aggregate response and each agent response, which could
  repeat non-final process narration instead of prioritizing useful findings.

## Changes already made

- `apps/backend/src/services/guildsAdapter.ts`
  - On HTTP 409, checks recent runs for the same agent and a user prompt
    containing the target company domain before adopting a run.
  - Reads the final assistant answer after that company's prompt, rather than
    concatenating all assistant messages in the run.
  - Fetches a Guild report file when the final answer references a path under the
    resolved Guild and returns the report content when available.
  - Requests final findings without process narration.
- `apps/backend/src/test/guildsAdapter.test.ts`
  - Covers recovery of a matching run after HTTP 409 and retrieval of its saved
    report, along with existing four-agent, timeout, and provider-error cases.
- `apps/web/components/PortfolioAView.tsx`
  - Avoids repeating the aggregate Guilds transcript when individual agent
    results are present.
- `docs/GUILDS_GTM_INTEGRATION.md`
  - Documents the response recovery behavior.
- Prospect Agent Workspace polling was previously changed to keep refreshing
  Guilds state independently after the provider dossier appears.

## Verification performed

- Backend TypeScript build passed.
- Focused Guilds adapter and My Company profiler tests passed (2/2).
- Web TypeScript typecheck passed.
- Web lint passed with two existing hook-dependency warnings in
  `AgentHealthCenterView.tsx` and `SearchHero.tsx`.
- Recovery was verified with mocked Guilds API responses. A fresh successful live
  Guilds run has not been verified after these changes.

## Running a new fresh research check

1. Restart both SignalFlow backend and web development processes so the changed
   code is loaded.
2. Start a new My Company research run for the company. A page refresh alone
   does not initiate new research, and old saved results are not automatically
   backfilled.
3. Confirm all four agent run IDs and terminal statuses in SignalFlow.
4. Compare each run with Guilds: run status/errors, the final assistant message,
   and any report file it references.
5. Confirm SignalFlow shows the useful report and that factual claims retain
   source/provenance information.
6. If Guilds reports quota, connection, or missing-tool errors, fix that
   provider/tool configuration; do not treat it as a UI rendering problem.

## Known limitations and recommended next step

- A Guilds run returning HTTP 409 is currently recovered by matching the
  company domain in a recent prompt. This is safer than accepting any run, but
  it is not as strong as correlating with a unique request ID. Add a unique
  SignalFlow request ID to every agent prompt and persist that ID with each run
  to eliminate ambiguity between two simultaneous requests for the same domain.
- Prospect research job state is held in memory; restarting the backend can
  interrupt monitoring and make the job unavailable. Durable database-backed
  job state and a restart-resumable worker are needed for production reliability.
- “Real-time” here means a fresh on-demand research snapshot plus UI polling for
  updates. It does not mean a continuously streaming company profile or a direct
  UI-to-OpenRouter connection.
