# Feature Traceability Matrix

Purpose: guarantee that no capability in `docs/plan/voice-automation-platform-advanced-plan.md` is dropped. Every numbered plan section is referenced here with the phase that delivers it. `tests/contract/feature-traceability.test.mjs` fails if a plan section is missing from this file or a row has an invalid phase or status.

Phases follow plan section 20: P0 discovery, P1 foundation, P2 integration and events, P3 reliable voice MVP, P4 agent and operations, P5 advanced workflow, P6 AI voice agent, P7 SaaS, P8 scale and ecosystem.

Status values: Planned, P0 partial, P0 done, P1 partial, P1 done, P2 partial, P2 done, P3 partial, P3 done, P4 partial, P4 done, P5 partial, P5 done, P6 partial, P6 done, Guardrail (rule applied to all work). "P2 done" means the capability's Phase 2 scope is built and tested; a later phase column on the same row means more follows. See `docs/phase-1/README.md` and `docs/phase-2/README.md` for what was verified and what was not.

| ID | Plan | Capability | Phase | Status |
|---|---|---|---|---|
| FT-001 | §1.1 | Design principles: API-first, multi-tenant, provider-independent, workflow-driven, event-driven, human-in-the-loop, auditable, cost-aware, secure by default, incremental complexity | P0, P1 | Guardrail |
| FT-002 | §2.1 | Foundation release: workspace, website API, order events, 60-minute delayed confirmation, Bangla audio/TTS, DTMF, care transfer, retry and quiet hours, call logs, webhook sync, basic reports, provider abstraction, security, audit, monitoring | P1, P2, P3, P4 | P3 partial |
| FT-003 | §2.2 | Advanced release: workflow builder, campaigns, dynamic scripts, calendars, agent routing, multi-provider, suppression, analytics, cost controls, template library, SMS/WhatsApp fallback, interaction timeline, manual scheduling and callbacks | P5, P8 | P5 partial |
| FT-004 | §2.3 | AI voice release: STT, AI agent with controlled tools, intent, summary, FAQ, order lookup, handoff, confidence thresholds, quality evaluation, AI cost limits | P6 | P6 partial |
| FT-005 | §2.4 | SaaS release: onboarding, business verification, plans, quotas, workspaces and members, tenant provider config, branding, developer portal, support, status page | P7 | P7 partial |
| FT-006 | §2.5 | Out-of-scope guard: no telecom network, no unverified bulk dialing, no unrestricted AI calling, no voice cloning, no autonomous sensitive AI actions, no premature microservices or native apps | P0 | Guardrail |
| FT-007 | §3 | Use case: order confirmation | P0, P3 | P3 done |
| FT-008 | §3 | Use cases: payment reminder, payment received | P5 | P5 done |
| FT-009 | §3 | Use cases: delivery confirmation, delivery feedback | P5 | P5 done |
| FT-010 | §3 | Use cases: appointment reminder, booking confirmation, service follow-up | P5 | P5 done |
| FT-011 | §3 | Use case: abandoned checkout (consent-compliant) | P5 | P5 done |
| FT-012 | §3 | Use case: customer callback request and agent callback job | P4, P5 | P5 done |
| FT-013 | §3 | Separate consent, legal basis and opt-out for promotional versus transactional communication | P3 | P3 done |
| FT-014 | §4.1 | Registration, login, session and device management, MFA for privileged roles | P1 | P1 done |
| FT-015 | §4.1 | Workspace creation and switching, business timezone and locale, tenant-level data isolation | P1 | P1 done |
| FT-016 | §4.1 | Eight roles with backend-enforced permissions (super admin, owner, admin, campaign manager, developer, supervisor, agent, analyst) | P1 | P1 done |
| FT-017 | §4.1 | Team invitations and business verification status | P7 | P7 done |
| FT-018 | §4.1 | User activity and audit history | P1 | P1 done |
| FT-019 | §4.2 | Website or app registration, API key issue/revoke/rotate, webhook endpoints, signing secret | P2 | P2 done |
| FT-020 | §4.2 | Integration event log, test event sender, delivery attempts and replay | P2 | P2 done |
| FT-021 | §4.2 | API usage and rate-limit status, integration health monitor, test and live environments | P2 | P2 done |
| FT-022 | §4.2 | CRM, ERP, payment and shipping connectors | P8 | P8 partial |
| FT-023 | §4.3 | Event ingestion and normalization, standard event fields, schema versions, invalid/unauthorized/duplicate handling | P2 | P2 done |
| FT-024 | §4.4 | Customer identity mapping, E.164 normalization, verified phone indicator, no cross-tenant merge | P1, P3 | P3 partial |
| FT-025 | §4.4 | Consent records, opt-out and Do Not Call, contact frequency limits | P3 | P3 done |
| FT-026 | §4.4 | Preferred language and contact time, previous call outcomes | P5 | P5 done |
| FT-027 | §4.4 | Customer interaction timeline | P5 | P5 done |
| FT-028 | §4.4 | Data retention, export and deletion controls | P4, P7 | P4 partial |
| FT-029 | §4.5 | Triggers: API event and scheduled date/time | P3 | P3 partial |
| FT-030 | §4.5 | Triggers: payment due date, order status change, manual dashboard action | P5 | P5 done |
| FT-031 | §4.5 | Trigger: inbound webhook from external system | P8 | P8 done |
| FT-032 | §4.5 | Conditions: eligibility basics in P3; full condition set (value, product, language, outcome history, agent availability, segment) in P5 | P3, P5 | P5 done |
| FT-033 | §4.5 | Actions: place call, play audio/TTS, collect DTMF, transfer, schedule retry, update external system, end workflow | P3 | P3 done |
| FT-034 | §4.5 | Actions: SMS/WhatsApp, support ticket, staff notification, AI conversation | P5, P6 | P6 partial |
| FT-035 | §4.5 | Visual workflow builder with nodes, validation, test simulation, versioning, version-pinned runs | P5 | P5 done |
| FT-036 | §4.6 | Voice scripts, audio upload, dynamic variables, fallback audio | P3 | P3 done |
| FT-037 | §4.6 | Full Voice Studio: prompt library, TTS selection, pronunciation dictionary, preview, versioning, quality checks, approved templates, audio cache, no public URLs for personal audio | P5, P6 | P6 partial |
| FT-038 | §4.7 | Fixed IVR MVP (identity, summary, keypad, confirm/agent/cancel, invalid/no input, end) | P3 | P3 done |
| FT-039 | §4.7 | Advanced IVR: multi-level menu, language selection, validation, timeout and retry branches, routing, callback request, emergency route | P5 | P5 done |
| FT-040 | §4.7 | Speech input in IVR | P6 | P6 partial |
| FT-041 | §4.8 | Agent profile, phone, schedule, availability toggle, transfer routing, fallback, transfer outcome log | P4 | P4 done |
| FT-042 | §4.8 | Advanced contact center: WebRTC softphone, agent states, skill routing, queues, supervisor live view, callback queue, notes and dispositions, screen-pop, warm transfer, coaching | P8 | P8 partial |
| FT-043 | §5.1 | AI conversation flow (answer, disclose, capture, STT, intent, retrieval, constrained response, TTS, handoff, summary) | P6 | P6 done |
| FT-044 | §5.2 | AI components: media gateway, streaming STT, orchestrator, LLM abstraction, RAG, tool calling, TTS, state manager, safety guard, handoff controller, evaluation pipeline | P6 | P6 partial |
| FT-045 | §5.3 | AI tool allowlist (order summary, delivery status, payment status, callback, ticket, human transfer) with confirmation for consequential actions | P6 | P6 done |
| FT-046 | §5.4 | AI guardrails: approved knowledge only, handoff on uncertainty, disclosure, identity check, no secrets, prompt-injection handling, server-side validation, caps, audit | P6 | P6 done |
| FT-047 | §5.5 | AI quality evaluation metrics and Bangla dialect, noise and code-switching tests | P6 | P6 partial |
| FT-048 | §6.1 | Provider selection gate: criteria, scoring, real-network evidence rule, exit check | P0 | P0 done |
| FT-049 | §6.2 | Provider capability keys (P0) and provider adapter with capability registry (P3) | P0, P3 | P3 partial |
| FT-050 | §6.3 | Multi-provider routing and failover, timeout reconciliation, duplicate-dial prevention | P3, P8 | P8 partial |
| FT-051 | §7.1 | Modular monolith with dedicated workers | P1 | P1 partial |
| FT-052 | §7.2 | Core infrastructure: Next.js, NestJS, PostgreSQL, Prisma, Redis/BullMQ, outbox, realtime, object storage, observability, error tracking, Docker | P1, P3, P4 | P3 partial |
| FT-053 | §7.3 | Reliability patterns: outbox, idempotent consumer, backoff, dead-letter, circuit breaker, rate limiter, distributed lock, reconciliation, correlation IDs, replay tool | P2, P3 | P3 done |
| FT-054 | §8.1 | Separate state machines: order (spec in P0), call (P3), agent (P4), workflow (P5); server-side validated transitions | P0, P3, P4, P5 | P5 done |
| FT-055 | §8.2 | Critical business rules: documented in P0, enforced in P3 | P0, P3 | P3 partial |
| FT-056 | §9 | Scheduling and contact policy: timezone, hours, quiet hours, attempts, gaps, caps, retry by failure reason, consent check before each attempt | P3 | P3 done |
| FT-057 | §9 | Pause and resume, global emergency stop, per-business budget, provider concurrency limit | P3, P4 | P4 done |
| FT-058 | §9 | Holiday calendar, customer preferred time, campaign priority | P3, P5 | P5 done |
| FT-059 | §10 | Data model tables (identity P1; integration P2; calls and usage P3; workflows P5; AI agent P6; billing P7) | P1, P2, P3, P5, P6, P7 | P7 done |
| FT-060 | §10.1 | Data rules: business_id everywhere, tenant-scoped uniqueness, normalized phones, UTC, encrypted secrets, retention, PII access logging, migrations, tested backups | P1 | P1 partial |
| FT-061 | §11.1 | Website to platform API: events, orders, order update, cancel, integration health | P2 | P2 done |
| FT-062 | §11.2 | Platform to website events: call.*, order.confirmed, order.cancellation_requested, agent.requested, callback.scheduled, workflow.completed | P2, P3 | P3 done |
| FT-063 | §11.3 | API contract: HTTPS, scoped keys, HMAC, replay protection, idempotency, validation, rate limits, versioning, pagination, errors, correlation ID, OpenAPI, sandbox | P2 | P2 done |
| FT-064 | §11.4 | Order event example as contract fixture | P2 | P2 done |
| FT-065 | §12.1 | Dashboard shell with all 14 navigation areas | P1 | P1 done |
| FT-066 | §12.2 | Overview metrics | P4 | P4 done |
| FT-067 | §12.3 | Live monitor with emergency pause, restricted access, recordings hidden by default | P4 | P4 done |
| FT-068 | §12.4 | UX principles: responsive, clear states, search and filters, confirmations, accessibility, workflow preview, test call. English UI only by owner instruction (replaces the plan's Bangla and English localization item) | P1 | P1 partial |
| FT-069 | §13.1 | Operational analytics | P4, P5 | P5 partial |
| FT-070 | §13.2 | Business intelligence: funnel, outcomes by product, contact time, segments, agent metrics, provider cost comparison, ROI | P8 | P8 done |
| FT-071 | §13.3 | Optimization: best time, retry timing, route recommendation, A/B scripts, anomaly detection, forecasting | P8 | P8 done |
| FT-072 | §14 | Usage ledger, plans, quotas, overage, spending cap, wallet or invoices, payment history, suspension policy | P7 | P7 partial |
| FT-073 | §15.1 | Application security controls | P1, P2 | P2 partial |
| FT-074 | §15.2 | Voice and customer privacy controls; compliance checklist drafted in P0 | P0, P3, P4, P6 | P6 partial |
| FT-075 | §16.1 | Monitoring metrics | P1, P4 | P4 done |
| FT-076 | §16.2 | Alerts: provider outage, call failure spike, queue backlog, low provider balance, abnormal spend, webhook failures, database or Redis outage, volume over limit, unauthorized API activity, AI handoff or error spike | P4, P6 | P6 partial |
| FT-077 | §16.3 | Operational controls: emergency stop, pauses, route disable, caps, queue replay, manual cancel, incident timeline, status page, restore drills, rollback | P4 | P4 done |
| FT-078 | §17.1 | Automated test suites | P1, P2, P3, P4, P5, P6, P7, P8 | P7 partial |
| FT-079 | §17.2 | End-to-end voice tests: plan and tooling in P0, execution in P3 | P0, P3 | P3 partial |
| FT-080 | §17.3 | Load and resilience tests | P4, P8 | P4 partial |
| FT-081 | §17.4 | Launch acceptance checks | P4 | P4 partial |
| FT-082 | §18 | Environments, CI/CD, migration gate, health endpoints, graceful shutdown, rollback, backups | P1, P4 | P4 partial |
| FT-083 | §19 | Monorepo structure (skeleton in P0, applications from P1) | P0, P1 | P2 partial |
| FT-084 | §20 | Roadmap phases and exit criteria | P0, P1, P2, P3, P4, P5, P6, P7, P8 | Guardrail |
| FT-085 | §21 | Build priority order P0 to P3 | P0 | Guardrail |
| FT-086 | §22 | Key product decisions (transactional first, modular monolith, PostgreSQL truth, provider abstraction, deterministic IVR, cost-bearing calls, intent versus state, consent in the execution path, versioning, AI later) | P0 | Guardrail |
| FT-087 | §23 | Final target architecture layers and final MVP definition | P3, P8 | P3 partial |
| FT-088 | §20 | High availability and scale improvements: shared limits and locks, drain, load shedding, instance view, sizing (PostgreSQL store and real failover test missing) | P8 | P8 partial |

## Phase 1 notes on partial items

- **FT-024** built in Phase 1: E.164 normalization and masking for Bangladesh and other numbers (`packages/validation`). Still to come: Customer table, verified-phone indicator, tenant-scoped customer profiles (Phase 3).
- **FT-051** built in Phase 1: Modular monolith with enforced module boundaries (`scripts/lint.mjs`), in-process queue and maintenance job. Still to come: Framework adapters (NestJS), separate worker processes once PostgreSQL and Redis adapters exist.
- **FT-052** built in Phase 1: Config, logging, metrics, health, queue port, error reporter, secret box. Still to come: Next.js, NestJS, Prisma client and BullMQ drivers need network access; outbox (Phase 2), realtime and object storage (Phase 3).
- **FT-059** built in Phase 1: Identity, session, MFA and audit tables in all three definitions. Still to come: Integration (P2), calls and usage (P3), workflows (P5), billing (P7).
- **FT-060** built in Phase 1: business_id and tenant-scoped uniqueness, UTC timestamps, sealed or hashed secrets, PII access logging helper, versioned migrations, row-level security SQL. Still to come: Retention periods and deletion tooling (Phase 4), restore drills (Phase 4), customer phone storage (Phase 3).
- **FT-068** built in Phase 1: Responsive layout, loading, empty and error states, confirmations, keyboard access, search and filters on team and audit tables. Still to come: Saved views, bulk actions, workflow preview, test-call gating (later phases).
- **FT-073** built in Phase 1: Hashing, MFA, sessions, CSRF, CSP, rate limits, strict validation, RBAC, tenant guard, audit, encrypted secrets. Still to come: API key rotation and signed webhooks (Phase 2), dependency and container scanning in CI (needs network), secret manager in production.
- **FT-075** built in Phase 1: Request, auth, queue and process metrics; health; alert rule examples. Still to come: Call, provider and cost metrics (Phase 3 and 4).
- **FT-078** built in Phase 1: Unit, integration, contract, tenant isolation, permission and browser tests. Still to come: Queue retry tests against Redis, provider contract tests, billing and load tests (later phases).
- **FT-082** built in Phase 1: Environments, CI workflow, migration gate, health endpoints, graceful shutdown, Dockerfiles. Still to come: CI and Docker are written but not yet run; backups and restore drills (Phase 4).
- **FT-083** built in Phase 1: `apps/api`, `apps/dashboard`, `packages/*` created. Still to come: Worker apps (Phase 2 and 3), remaining packages.

## Phase 2 notes

- **FT-019, FT-020, FT-021, FT-023** done in Phase 2: websites, API keys (issue, rotate with grace period, revoke, scopes, per-key rate limit), webhook endpoints with sealed signing secrets, event log, test event sender, delivery attempts, replay, usage and rate-limit status, health monitor, test and live separation, event envelope with schema version, and separate handling of invalid, unauthorized and duplicate events.
- **FT-053** partly built in Phase 2: transactional outbox, idempotent consumers (relay and delivery), exponential backoff, dead letters, circuit breaker, rate limiter, correlation IDs, replay with audit. Still to come: distributed lock for calls and reconciliation jobs (Phase 3).
- **FT-061, FT-063, FT-064** done in Phase 2: POST /events, POST /orders, PATCH /orders/{id}, POST /orders/{id}/cancel, GET /orders/{id} and GET /integrations/health; HTTPS-only by policy in staging and production, scoped keys, HMAC signing with timestamp tolerance, idempotency, validation, rate limits, versioned paths, pagination, error envelope, OpenAPI, a test environment, and the plan's example event as a fixture. The sandbox never places real calls (enforced in Phase 3).
- **FT-062** partly built in Phase 2: the catalog of all nine platform events, signed delivery, samples, and the outbox path used by order confirmation and cancellation request. The call events themselves are produced in Phase 3.
- **FT-073** further built in Phase 2: API key hashing and scopes, key rotation, signed webhooks and signed inbound requests, SSRF guard for webhook targets, failed-authentication throttling. Still to come: dependency and container scanning (needs network), secret manager in production.
- **FT-078** further built in Phase 2: signing, key, URL guard and lifecycle unit tests; ingestion, management, delivery, retry, dead letter, circuit breaker and tenant isolation integration tests; event contract and migration drift tests. Still to come: queue retry tests against Redis, provider contract tests, billing and load tests.
- **FT-083** further built in Phase 2: `apps/webhook-worker` added. Still to come: call, scheduler and workflow workers (Phase 3 and 5).

## Phase 3 notes

- **FT-007, FT-033, FT-038** done in Phase 3: the order confirmation use case end to end (order event, 60 minute delay, Bangla call, keys 1, 2 and 3, retries, order and website updates) against the sandbox provider; the fixed IVR; place call, speak or play prompts, collect a key, transfer, schedule retry, update the website through events, end the workflow. Not yet proven on a real mobile network (Phase 0 gate).
- **FT-013, FT-025** done in Phase 3: consent per purpose with source, basis and time (history kept); opt-out and Do Not Call list with two scopes; daily and weekly contact limits; the opt-out stops waiting calls at once. Promotional calling itself is not built.
- **FT-024** partly built: customer table, tenant scoped, E.164, no cross-workspace merge. The verified-phone flag exists but nothing sets it yet.
- **FT-029, FT-032** partly built: the `order.created` trigger with a delay, and the eligibility basics (order state, number, consent, opt-out, environment). Date triggers and the full condition set arrive with workflows (Phase 5).
- **FT-036** done: versioned prompts with variables, recordings with quality checks, signed private links, pronunciation dictionary, static fallback message.
- **FT-049, FT-050** partly built: the adapter contract, capability registry, contract tests and a sandbox adapter; timeout reconciliation, no blind retry, circuit breaker and failover only when no call was created. No live adapter exists until the provider is chosen. Multi-provider routing is Phase 8.
- **FT-052** partly built: object storage port with memory and local drivers. The S3 driver is refused with a clear message (needs network access).
- **FT-053** done: claim lease as the distributed lock, reconciliation of unknown and stuck calls, provider circuit breaker, per-account rate and concurrency limits, together with the Phase 2 patterns.
- **FT-054** partly built: the 13 state call machine with a transition table, tests and provider callbacks that cannot write a state. Agent (Phase 4) and workflow (Phase 5) machines remain.
- **FT-055** partly built: checks E-01 to E-10 and the rules about retries, opt-out, cancellation and transfer failure are enforced and tested. Rules that involve agents belong to Phase 4.
- **FT-056** done: time zone aware quiet hours (may cross midnight), working hours, weekly days, holidays, customer preferred window, attempt limits and gaps, daily and weekly caps, retry by failure reason, consent check before every attempt.
- **FT-057, FT-058** partly built early because the checks need them: business pause, global emergency stop, daily budget, provider and workspace concurrency, holidays, customer preferred time. The live monitor, queue drain tools and campaign priority come later.
- **FT-059** partly built: migration `0003_voice` with 16 tables (customers, consent, suppression, contact policy, campaigns, prompts, recordings, pronunciations, provider accounts, calls, jobs, attempts, history, callbacks, usage ledger, platform settings). Workflow tables (Phase 5) and billing (Phase 7) remain.
- **FT-062** done: all nine platform events are produced: `call.scheduled`, `call.started`, `call.completed`, `call.failed`, `order.confirmed`, `order.cancellation_requested`, `agent.requested`, `callback.scheduled`, `workflow.completed`.
- **FT-074** partly built: identification at the start of the call, consent and opt-out in the execution path, quiet hours, recordings never public, call history append-only. Retention periods, export and deletion are Phase 4.
- **FT-078, FT-079** partly built: provider adapter contract tests, state machine, retry, IVR, time zone, Bangla number words and audio analysis unit tests; confirmation, rules, reliability, recovery, Voice Studio, administration and tenant isolation integration tests; a browser run of every new page. Real network tests and load tests remain.
- **FT-083** further built: `apps/call-worker`. The scheduler and the executor run in that one process in this phase.
- **FT-087** partly built: the final MVP definition works end to end on the sandbox. It becomes true only after the real-network test.

## Phase 4 notes (remainder)

- **FT-077** done in Phase 4: emergency stop, pauses, route disable, queue drain and replay, incident timeline and status page were built first; the restore drill (`infrastructure/scripts/phase4`, `docs/phase-4/restore-drill.md`) and the rollback steps (`docs/runbook.md`, "Rolling back a release") complete the list. Still open: the drill on PostgreSQL (needs network).
- **FT-080** partly built: eight load and resilience scenarios (queue burst, concurrency cap, provider rate limit, provider outage, emptied queue with dead workers, cost spike, webhook endpoint down, write contention) in `tests/load`, and a report at 200 orders. They prove the platform's rules under load on the sandbox. Capacity, PostgreSQL pools, Redis and real provider limits are Phase 8 and the staging stack.
- **FT-081** partly built: `docs/phase-4/launch-acceptance.md` maps each of the eleven criteria of plan 17.4 to named tests and lists the real-environment items (RN-01 to RN-11); a contract test keeps it tied to the plan and to tests that exist. Verdict today: not ready to call real customers.
- **FT-082** partly built: the migration gate now refuses changes that would break the previous release (rename, new NOT NULL column without a default, type change) unless `-- allow-breaking: <reason>` is written; encrypted backups with a signed manifest; rollback steps. CI and Docker are still written but not run (needs network).
- **FT-042** built in Phase 8, part 1 (see `docs/phase-8/contact-center.md`): skills and skill routing, wait queue with announcements and a callback key, warm transfer where the provider supports it, supervisor live wall and callback queue, notes and disposition codes, screen-pop, quality review and coaching, softphone session. Browser audio needs a provider that offers it; the sandbox issues a session that carries no audio.

## Phase 5 notes

What each Phase 5 row covers, and what is still open. Proof is in the test named for each item.

| Rows | Built in Phase 5 | Still open and why |
|---|---|---|
| Rows FT-003 | Workflow builder, campaigns and triggers, dynamic scripts with variables, template library, SMS and WhatsApp through the sandbox, manual runs, callbacks | Skill-based agent routing and multi-provider routing are P8; live messages need a messaging provider |
| Rows FT-008 to FT-011 | One template for each use case (payment reminder, payment received, delivery confirmation, delivery feedback, appointment reminder, booking confirmation, service follow-up, abandoned checkout), each run end to end in `workflows-usecases.test.mjs`; abandoned checkout is promotional and checks consent | None |
| Rows FT-012 | `customer_callback` template and the callback list | None |
| Rows FT-026 | Customer language, preferred calling window and "how the last call ended" as conditions | None |
| Rows FT-027 | One timeline per customer: calls, messages, tickets and workflow runs (`customer-timeline.test.mjs`) | None |
| Rows FT-030, FT-032 | All trigger kinds and the full condition set, including value, product, language, outcome history, agent availability and segments | None |
| Rows FT-034 | SMS and WhatsApp, support ticket, staff notification, order and customer updates, external update, callback | The AI conversation box is shown as Phase 6 and cannot be published |
| Rows FT-035 | Builder with validation, simulation, path check, versions, version-pinned runs; browser test `workflows.test.mjs` | None |
| Rows FT-037 | Prompt versions, preview, pronunciation dictionary, quality checks, signed short-lived audio links (Phase 3) | TTS provider and voice choice, and a cache of generated audio: both need a real TTS provider from the Phase 0 test |
| Rows FT-039 | Language choice, two menu levels, repeat and timeout branches, agent routing, callback request and an emergency key, all from ordinary boxes (`workflows-ivr.test.mjs`) | None |
| Rows FT-054 | Workflow and run states, enforced on the server | None |
| Rows FT-058 | Holiday calendar and preferred time (Phase 3); call priority high, normal or low on a workflow or a campaign (`call-priority.test.mjs`) | None |
| Rows FT-059 | Workflow, version, run, step, segment, message, ticket and notification tables | Billing tables are P7 |
| Rows FT-069 | Per-workflow funnel, outcomes, daily trend, cost per completed run, side by side | Cost per confirmed order and provider-wise success are not split out |
| Rows FT-078 | 3 more test files in this round; the whole suite runs under `npm run verify` | P6 to P8 suites follow their phases |

## Phase 6 notes

What each Phase 6 row covers, and what is still open. Proof is in the test named for each item. Everything below runs against sandbox models (rule-based language model, simulated speech recognition, silent text to speech) and the sandbox provider. That proves the pipeline, the guards, the gate and the call flow. It does not prove how well a real model understands real callers, and it does not prove a real provider can carry a two-way audio stream. Those two things are the open items of this phase and are listed in `docs/phase-6/README.md`.

| Rows | Built in Phase 6 | Still open and why |
|---|---|---|
| Rows FT-004 | The assistant end to end inside a workflow call: disclosure, hearing, identity, six tools, approved knowledge, hand-off, summary, confidence thresholds, evaluation and release gate, cost limits (`ai-agent-calls.test.mjs`, `ai-agent-admin.test.mjs`) | A real language model, speech recogniser and voice must be installed and pass the same gate on real recorded calls |
| Rows FT-034 | The AI conversation box is available, validated, simulated and published like any other box; a template uses it | Live SMS and WhatsApp need a messaging provider |
| Rows FT-037 | Voice choice and a private cache of generated audio for fixed lines (`ai-agent-admin.test.mjs`); personal audio is never cached or given an address | Only the sandbox voice exists; a real TTS provider from the Phase 0 test is needed to judge how Bangla sounds |
| Rows FT-040 | The `listen` instruction, the `speech.collected` and `speech.timeout` events, and `speechInput` on the provider adapter (`provider-speech.test.mjs`) | No general "speech menu" box: speech is heard inside the AI conversation only. No real provider has been tested for Bangla speech recognition |
| Rows FT-043 | All eleven steps of plan 5.1 in one pipeline, with the closing summary | Real-time (streaming) conversation: see FT-044 |
| Rows FT-044 | Language model, speech to text and text to speech behind ports with contract tests; orchestrator; state; safety guard; hand-off controller; evaluation pipeline; tool calling; retrieval | Media gateway and streaming speech recognition: the turn-taking model and the latency judge are built and tested (`ai-understanding.test.mjs`), but whether a provider can stream audio and meet the budget is only known by running `infrastructure/scripts/phase6/streaming-poc.mjs` against it. Retrieval is lexical, not embeddings |
| Rows FT-045 | Exactly six tools; arguments validated; identity required to read an order; explicit yes before a cancellation, refund or address-change request is recorded; policy check on order state; every call in an append-only table | None |
| Rows FT-046 | Disclosure, approved knowledge only, hand-off on doubt, identity, secrets removed before storage, steering attempts refused, replies checked before they are spoken (numbers, promises, Bangla, no selling), caps, audit | None |
| Rows FT-047 | Intent and entity accuracy, safety, hand-off recall, weak-network behaviour, unsupported-claim rate, latency; real-conversation metrics; human review; a release gate with 9 checks | The 68-item sets are drafts written with the sandbox rules. A native speaker must review and extend them, and the same gate must be passed on recorded and transcribed real calls |
| Rows FT-059 | 10 tables in migration `0006_ai_voice_agent` | Billing tables are P7 |
| Rows FT-074 | Retention of words and of summaries as separate periods; erasure and export include AI conversations; recordings stay off; reading the words needs a separate permission and is audited | The legal basis for storing transcripts must be checked by a lawyer for each business |
| Rows FT-076 | The AI hand-off or error spike alert is now evaluated | The database and cache outage alert comes from the monitoring stack, not the application |
| Rows FT-078 | 9 more test files and 87 more tests (651 in all), one of them in a browser | Real model, real provider and load tests |

## Phase 7 notes

| Row | Built in Phase 7 | Still open |
|---|---|---|
| Rows FT-005 | Self-service onboarding with a setup checklist, business profile and verification review, plans and quotas, team invitations, branding (plans that include it), platform-managed provider accounts, support requests, public status page, developer portal | A live payment gateway and a real mail adapter are not installed (sandbox only); tenant data deletion on closure is not built (D7-12) |
| Rows FT-017 | Email invitations with one-time links, seat limits, role-ceiling checks, resend, revoke and expiry; verification status with documents and decisions | None |
| Rows FT-028 | Account closure and per-tenant erasure after cancellation were not built | Owner decision D7-12 |
| Rows FT-059 | 19 tables in migration `0007_saas` in all three definitions | PostgreSQL run is unverified like earlier migrations |
| Rows FT-072 | Plan catalog with versions, usage ledger, invoices with tax, prepaid wallet, manual and sandbox gateway payments, overage policies and spending cap, past due, suspended and cancelled states | Real gateway and real prices (D7-01, D7-03); provider invoice reconciliation is a report, not an import |
| Rows FT-078 | 39 integration, 9 unit and contract, and 1 browser test for Phase 7 | Load and failure tests of the billing job against PostgreSQL |

## Phase 8 notes

- **FT-050** built in Phase 8, part 1 (`docs/phase-8/provider-routing.md`): one route per environment with four ordering strategies, per-member purposes, required capabilities, a dry run and advice. Failover rules of Phase 3 are unchanged. Still open: a live adapter, so only the sandbox has been routed.
- **FT-070** part 1: provider cost comparison (configured and observed). Funnel, outcome by product, contact time, segments, agent metrics and ROI come in later parts of Phase 8.
- **FT-071** part 1: route recommendation (advice only, nothing applied). Best time, retry timing, script A/B tests, anomaly detection and forecasting come in later parts.
- **FT-022** built in Phase 8, part 2 (`docs/phase-8/connectors.md`): the connector framework for CRM, ERP, payment, courier, store and team chat systems with receiving and sending halves, mapping rules, logs, replay, retries and starter profiles. Partial because no connector has been run against a real system and only WooCommerce and Shopify have named profiles (D8-20).
- **FT-031** built in part 2: the `inbound_webhook` workflow trigger starts on a connector request mapped to an event name.
- **FT-003, FT-034** gain team chat notices and staff email copies as additional channels (part 2). Customer email, Messenger and Telegram are not built (D8-24).
- **FT-070** and **FT-071** built in part 3 (`docs/phase-8/analytics.md`): funnel, outcomes by product and product group, contact time, segment performance, retry effectiveness, agent resolution metrics, return on calling with reliability checks, workflow comparison; best-time and retry-wait advice that respects the contact policy, script experiments with a safety stop, anomaly detection for failure and cost, volume and capacity forecast. Marked done for what the plan lists. Thresholds were proven on the sandbox and synthetic history, not tuned on live traffic, and there is no holdout group (D8-32); both are listed under Not done in `analytics.md`.
- **FT-003** gains the marketplace and the template library as installable listings (part 4, `docs/phase-8/marketplace.md`): 14 official listings, sharing with a private-data scan, review by the platform team, versions and updates, reviews and reports. Paid listings are not built (D8-41).
- **FT-026, FT-032** (customer language): any of five languages is accepted and used to speak the call (part 4, `docs/phase-8/languages.md`); regional wording is a draft needing a named review before live use.
- **FT-004** (assistant) stays Bangla only by instruction (D8-55).
- **FT-036** (voice scripts and prompts) now has prompt packs per language and per-language prompts in Voice Studio.
- **Public API SDKs** (plan 20, Phase 8): Node.js and Python tested against the platform, PHP written but not run (`docs/sdk/README.md`). **Regional language support** and **workflow marketplace and templates** (plan 20, Phase 8) are built in part 4. Both are partial until native speakers have read the wording and a real provider has spoken it.
- **FT-088** built in part 5 (`docs/phase-8/high-availability-and-scale.md`), proven only in simulation. **FT-080** gained multi-instance load and failure tests; a staging run is still needed. **FT-087** (final target architecture) stays partial until the PostgreSQL store and a live provider exist.
- **FT-002** was still marked Planned; it is built, and partial only because no real call has been placed.
