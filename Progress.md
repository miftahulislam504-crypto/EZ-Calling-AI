# Progress

Last updated: 2026-12-21

## Phase status

| Phase | Name | Status |
|---|---|---|
| 0 | Product discovery and technical validation | Deliverables complete; exit gate OPEN (real-network provider test pending, owner action) |
| 1 | Platform foundation | Deliverables built and tested (179 tests, lint, typecheck, browser run); exit gate OPEN: PostgreSQL, Redis, framework adapters, Docker and CI written but not run (no network) |
| 2 | Integration and event layer | Deliverables built and tested (261 tests with browser, lint, typecheck, migration gate, Chromium run); exit gate OPEN: migration 0002, shared queue and a standalone worker process not run (no network); call events wait for Phase 3 |
| 3 | Reliable voice MVP | Deliverables built and tested against the sandbox provider (387 tests with browser, lint, typecheck, migration gate, Chromium run); exit gate OPEN: no real call has been placed, no live provider adapter exists (needs the Phase 0 real-network test, owner action); migration 0003 not applied to PostgreSQL |
| 4 | Agent and operations | Built and tested against the sandbox (agents and routing, live monitor with SSE, failure queue, controls, alerts and incidents, cost dashboard, operations analytics, retention, export and erasure, encrypted backups and restore drill, rollback steps and migration rollback gate, load and resilience tests, launch acceptance file; 474 tests with browser, lint, typecheck, migration gate). Exit gate OPEN: launch acceptance says NOT READY for real customers (RN-01 to RN-11 in docs/phase-4/launch-acceptance.md: real calls, PostgreSQL incl. the restore drill, Redis, S3, legal answers, Bangla review, support ownership). Advanced contact center (agent notes and dispositions, skill routing, queues, warm transfer, softphone) stays in Phase 8 (P4-17); migration 0004 not applied to PostgreSQL |
| 5 | Advanced workflow platform | Built and tested against the sandbox: workflow engine, visual builder, versions and publish gate, 10 templates, schedules and segments, messaging, tickets, notifications, analytics (564 tests, lint, migration gate, Chromium run of the main screens). Exit gate OPEN: see `docs/phase-5/README.md`, section What is not done |
| 6 | AI voice agent | Built and tested against sandbox models (651 tests with browser, lint, typecheck, migration gate): assistant inside workflow calls, six-tool allowlist, identity check, approved knowledge, hand-over, guards, evaluation and release gate, cost limits, retention and erasure, AI alert, four Voice Studio tabs. Exit gate OPEN: no real language model, speech recogniser or voice installed; the evaluation sets are drafts needing native review; the streaming proof of concept has not been measured on a real provider (see `docs/phase-6/README.md`, AI-01 to AI-06) |
| 7 | Multi-business SaaS | Built and tested against the sandbox (700 tests with browser, lint, migration gate): plans with versions, subscriptions, usage ledger, invoices, wallet, payments, quotas, unpaid-account policy, onboarding and verification, caller ID approval, invitations, account recovery, support, public status page, developer portal, platform administration; exit gate OPEN: no real payment gateway or mail adapter, no PostgreSQL run, no live provider (decisions D7-01 to D7-17 in `docs/phase-7/decisions.md`) |
| 8 | Scale and ecosystem | All five parts built, version 0.8.0; exit gate OPEN (simulation only: no PostgreSQL store, real Redis or live provider). Part 5: shared limits and locks, lockouts kept in the database (migration 0012), drain, load shedding, Cluster screen, sizing tool, final documentation (929 tests, 921 passing, 8 browser tests skipped, lint, type check, migration gate). Part 1 done and tested against the sandbox (727 tests, 720 passing, 7 browser tests skipped without Playwright, lint, migration gate): multi-provider routing and failover, advanced contact center (skills and skill routing, wait queue, warm transfer, dispositions and notes, screen-pop, supervisor wall, quality review and coaching, softphone session), provider cost comparison and route advice. Part 2 done and tested against the sandbox and a local receiver (766 tests, 759 passing, 7 browser tests skipped, lint, migration gate): connectors for CRM, ERP, payment, courier, store and team chat systems (receiving, mapping rules, request log and replay, sending with retries and circuit breaker, starter profiles), the inbound webhook workflow trigger, staff email copies, and the product renamed EZ Calling AI. Part 3 done and tested against the sandbox and synthetic history (809 tests, 802 passing, 7 browser tests skipped, lint, migration gate): funnel, outcomes by product and product group, contact time, segment performance, retry effectiveness, agent resolution metrics, return on calling with reliability checks, best-time and retry-wait advice that respects the contact policy, voice script experiments with a safety stop, anomaly detection for failure and cost, volume and capacity forecast. Part 4 done and tested against the sandbox and a local stub (888 tests, 880 passing, 8 browser tests skipped, lint, migration gate): workflow marketplace (14 official listings, sharing with a private-data scan, platform review, versions, updates, reviews, reports) and voice script packs, regional language support (Bangla, English, Sylheti, Chittagonian, Rangpuri with a named review before live use, translations inside workflows, English number words), and public API SDKs for Node.js, Python and PHP (PHP written but not run). Part 5 (high availability and scale, final documentation, version 0.8.0) not started |

## Phase 0 checklist

- [x] Repository skeleton from plan section 19 (apps, packages, infrastructure, prisma, docs, tests)
- [x] Plan copied into `docs/plan/` as the project reference
- [x] Feature traceability matrix: 87 capabilities, every plan section referenced, checked by test
- [x] First use case defined, owner decisions OD-01 to OD-11 listed (01-first-use-case.md)
- [x] Order lifecycle mapped; machine-readable spec plus drift test (02, specs/order-lifecycle.json)
- [x] Confirmation and cancellation rules: 10 eligibility checks, 13 rules, outcome matrix (03)
- [x] Provider longlist with vendor questionnaire, claims marked unverified (04)
- [x] Bangla prompt pack P01 to P12 and intelligibility test sentences
- [x] Real-network test plan: groups A to K, mapped to gate criteria (05)
- [x] Number, caller ID and compliance checklist (06); not legal advice
- [x] Cost and concurrency model with CLI (07, `phase0:cost`)
- [x] Provider limitations register with 8 hypotheses (08)
- [x] Provider selection gate (15 criteria, real-network evidence rule, exit check) and capability keys
- [x] Webhook capture server and analyzer (latency, duplicates, out-of-order, signature checks)
- [ ] Real-network run with at least one provider (T-A to T-J), owner action
- [x] Owner decisions OD-01 to OD-11 confirmed (2026-11-23); OD-04 quiet hours changed to 23:00 to 07:00, legal confirmation pending
- [ ] Compliance answers C-01 to C-18 obtained in writing
- [ ] Native Bangla speaker review of the prompt pack
- [ ] `npm run phase0:score -- docs/phase-0/data/provider-results.json --strict` exits 0

## Phase 1 checklist

- [x] Monorepo layout, `.editorconfig`, coding standards, repository lint with architecture rules, TypeScript `checkJs` typecheck (clean)
- [x] Shared packages: contracts (roles, 42 permissions, navigation, error contract), security, observability, validation (E.164), config (fail-fast), queue
- [x] API modular monolith: audit, users, businesses, members, auth, permissions, observability; request pipeline with CSRF, CORS, rate limits, strict validation, tenant guard
- [x] Authentication: registration modes, scrypt, password policy, lockout, sessions and devices, TOTP with recovery codes, forced password change
- [x] Tenant model: workspaces, switching, timezone and locale, suspension, 404 for non-members, platform admin without implicit data access
- [x] RBAC: eight roles, server-side checks on every route, grant rules, last-owner protection, MFA policy for privileged roles
- [x] Audit: hash-chained append-only log, verification, filters, PII access helper, atomic with the action
- [x] Observability: JSON logs with redaction and correlation id, Prometheus metrics, health, status, error reporter port, example alerts
- [x] Dashboard: English premium UI, 14 navigation areas, auth, onboarding, MFA gate, overview, team and roles, settings (workspace, profile, security, audit), platform administration, light and dark, responsive, strict CSP
- [x] Database definitions: Prisma schema, SQL migration with RLS and append-only trigger, migration gate, three-way drift test
- [x] OpenAPI generated from routes and drift-tested
- [x] Browser end-to-end run in Chromium, screenshots in `docs/phase-1/screenshots/`
- [x] CI workflow, Dockerfiles, docker-compose, deployment guide, runbook (written, not run)
- [ ] NestJS, Next.js, Prisma client and BullMQ adapters running (needs network access)
- [ ] PostgreSQL store passes the whole suite; migration applied and checked with `prisma validate` and `migrate diff`
- [ ] BullMQ driver passes the queue behaviour tests against Redis
- [ ] Docker images built, compose stack and CI run
- [ ] Dependency and container scanning in CI (needs network)

## Phase 2 checklist

- [x] Websites: register, edit, disable, request signing secret (sealed, shown once, rotation with grace period)
- [x] API keys: issue (test and live), hash only, scopes, expiry, per-key rate limit, revoke, rotate with grace period, last used, usage and rate-limit status
- [x] Integration API: `POST /events`, `POST /orders`, `PATCH /orders/{id}`, `POST /orders/{id}/cancel`, `GET /orders/{id}`, `GET /integrations/health`
- [x] Event envelope and schema validation (all plan 4.3 fields, schema version, strict payloads, 15 inbound types); invalid, unauthorized and duplicate events handled separately
- [x] Idempotency (header and event id), conflict on reuse, retry of failed events, concurrent duplicates
- [x] Order mirror and server-side order state machine (code equals the Phase 0 spec, checked by test); cancellation request separate from cancellation
- [x] Transactional outbox with idempotent relay; `orders.transition()` emits `order.confirmed` and `order.cancellation_requested` atomically
- [x] Signed outgoing webhooks: HMAC with timestamp, two signatures during rotation, SSRF-safe client, exponential retry, circuit breaker, 410 handling, sweeper, attempt log
- [x] Optional signed inbound requests with replay window
- [x] Dead letters, replay of events, deliveries and dead letters (audited), dismissal
- [x] Test event sender (any of the nine platform events), test and live separation, integration health monitor, API usage view
- [x] Dashboard: Integrations (overview, websites and keys, webhooks, deliveries, developer guide) and Orders and Events (event log, orders, needs attention); light, dark, mobile
- [x] Developer guide with Node, Python and PHP verification (Node and Python executed by tests); reference receiver
- [x] Migration `0002_integration` (11 tables, RLS, append-only order history), drift test extended
- [x] `apps/webhook-worker` entry with a guard against private drivers; Dockerfile written
- [x] OpenAPI regenerated (74 operations); traceability matrix updated
- [x] Browser run in Chromium, screenshots in `docs/phase-2/screenshots/`
- [ ] Migration 0002 applied to PostgreSQL; `prisma validate` and `migrate diff` (needs network)
- [ ] Worker running as its own process on shared Redis and PostgreSQL (needs the adapters)
- [ ] Real https webhook to your staging site verified with your own receiver code (owner and website developer)
- [ ] Retention and deletion policy for events, orders and delivery history (owner decision)
- [ ] Call and workflow platform events produced by real code (Phase 3)

## Phase 3 checklist

- [x] Provider adapter contract, capability registry, contract tests every adapter must pass, provider accounts (sealed secrets, per environment), circuit breaker, rate and concurrency limits
- [x] Sandbox adapter: simulated network with ten scenarios, signed callbacks, never places a real call; test environment uses only it, live never does
- [x] Call state machine: 13 states, one transition table (42 transitions), tested; provider callbacks cannot write a state
- [x] Delayed scheduler and call worker: claim as lock, pre-call checks E-01 to E-10, prompts and order data pinned per attempt, attempt records, `apps/call-worker`
- [x] Fixed IVR: introduction, summary, menu, keys 1, 2, 3, repeat once on invalid or no key, fallback message, transfer with callback fallback
- [x] Provider webhook processor: signature and replay check, duplicate, late and out-of-order callbacks recorded and ignored, stale attempts answered with hang-up
- [x] Timeout reconciliation (no blind retry), outage handling without using attempts, stuck-call reconciliation, crash recovery of claims
- [x] Retry engine by failure reason; quiet hours, working hours, holidays, customer window, attempt and contact limits, budget, pause, global emergency stop
- [x] Customers, consent per purpose, opt-out and Do Not Call, callback requests
- [x] Voice Studio: 13 prompts, versions, variables, recordings with quality checks and signed links, pronunciation dictionary, spoken Bangla numbers
- [x] Campaigns (draft, activate, pause, test call), usage ledger, basic reports, all nine platform events produced
- [x] Dashboard: Calls, Campaigns, Voice Studio, Customers and contact policy, Analytics, Usage and billing, Voice providers tab, Overview voice section; English, light and dark, phone width, no emoji
- [x] Migration `0003_voice` (16 tables, RLS, append-only call history and usage), drift test; OpenAPI regenerated (119 operations); traceability updated; typecheck clean
- [x] Browser run in Chromium, screenshots in `docs/phase-3/screenshots/`
- [ ] Real-network run with a live provider and its adapter (Phase 0 gate, owner action)
- [ ] Native Bangla speaker review of prompts and number words (owner action)
- [ ] Migration 0003 applied to PostgreSQL; `prisma validate`; suite against PostgreSQL (needs network)
- [ ] Call worker as its own process on shared Redis and PostgreSQL; S3 audio storage (needs network)
- [x] Retention and deletion for calls, consent and recordings: built in Phase 4 (policy, preview, purge, export, erasure); automatic purging stays off until the owner turns it on (P4-01)
- [x] Load test of the scheduler and call volume: eight scenarios in `tests/load`, report in `docs/phase-4/load-report.md` (sandbox, one process; not a capacity figure)

## Phase 4 checklist

- [x] Owner decisions applied and pinned by tests: 4 calls a day and 12 a week, callback 60 minutes, greeting "আসসালামু আলাইকুম", no confirmation calls to opted-out customers (docs/phase-4/decisions.md)
- [x] Agents: directory, schedule, availability, state machine (5 states, one transition table), presence history, archive and restore
- [x] Transfer routing: round robin and least busy, hunt through agents, fallback number, campaign number, then callback; transfer outcome log; stuck-state sweep
- [x] Agent console: own availability, transferred calls with order context and no phone number, callbacks with audited number, complete with a note
- [x] Live monitor: snapshot and server-sent events with polling fallback, masked numbers, no recordings or transcripts, per-user stream limit, shutdown closes streams
- [x] Controls: pause workspace, pause campaign, disable provider route, drain queue with preview, reset agent; all audited
- [x] Failure queue with replay, review, start now, cancel, dismiss and replay all
- [x] Alerts and incidents: 10 evaluated rules, de-duplication, auto resolve, manual incidents, notes, timeline, editable thresholds
- [x] Cost dashboard and operations analytics; Overview numbers of plan 12.2
- [x] Data retention policy (off by default), preview, purge, customer export and erasure, request log
- [x] Dashboard: Agents, Live Monitor (live, failure queue, incidents, alert rules), Cost dashboard, Operations analytics, Data and privacy, status page
- [x] Migration `0004_operations` (10 tables, RLS, append-only history), Prisma models, drift test; OpenAPI regenerated; traceability updated
- [x] Security tests: tenant isolation of every new table and route, RBAC matrix over every Phase 4 route and role
- [x] Browser run in Chromium
- [x] Encrypted backups (AES-256-GCM, signed manifest), verify, restore into an empty folder, prune; restore drill with seven checks and a report; rollback section of the runbook; migration gate refuses changes the previous release cannot live with (`-- allow-breaking`)
- [x] Load and resilience tests: eight scenarios (queue burst, concurrency cap, provider rate limit, provider outage, emptied queue and dead workers, cost spike, webhook endpoint down, write contention), runner and report at 200 orders; launch acceptance file with the eleven criteria of plan 17.4 tied to named tests by a contract test
- [x] Agent notes and disposition codes, skill routing, queues, warm transfer, softphone, coaching (plan 4.8 advanced): built in Phase 8 part 1 (FT-042, decision P4-17); browser audio and warm transfer on a real provider still need a provider that offers them
- [x] Notifications for alerts: in-app inbox, done in Phase 5 (copies by SMS or WhatsApp need a live messaging provider)
- [ ] Migration 0004 applied to PostgreSQL; suite against PostgreSQL; restore drill on PostgreSQL (needs network)
- [ ] Launch acceptance items RN-01 to RN-11 (docs/phase-4/launch-acceptance.md), owner and developer actions

## Phase 6 checklist

- [x] `packages/ai-agent` (pure, no I/O): Bangla text handling (normalisation, spoken variants, spoken digits, number words), guards (secrets, steering attempts, opt-out, distress, identity, reply check), six-tool allowlist with validation, intents and sandbox model, ports for language model, speech to text and text to speech with sandbox adapters, lexical retrieval, 68 evaluation utterances, evaluation metrics and release gate, streaming turn taker and latency judge
- [x] Provider contract: `listen` instruction, `speech.collected` and `speech.timeout` events, `speechInput` on the adapter (not one of the seven plan keys), sandbox speech scripting
- [x] Workflow engine: AI conversation box available with four exits (completed, hand off, not available, no response), validation, interpreter, simulator, publish-gate warning when "AI not available" is not connected; template 11 "Order confirmation with AI assistant" (207 paths, fully checkable)
- [x] Module `apps/api/src/modules/ai-agent`: agent profile with immutable versions, approved knowledge, tools, conversation orchestrator, evaluation, cost, privacy, TTS cache, 25 routes; `calls.flow` starts the assistant, passes speech, closes it on hang-up, reports transfer results
- [x] Safety: fixed disclosure and safety lines, identity before order details, secrets removed before storage, steering attempts refused, replies checked (secret requests, ungrounded numbers and promises, Bangla, no selling), explicit yes before cancel, refund or address-change requests (recorded as tickets only), opt-out by voice
- [x] Release gate: live needs two confirmations, a non-sandbox model and a passed evaluation of this configuration within 30 days; changing a live configuration switches it off
- [x] Limits and cost: turns, seconds, cost per conversation, conversations at once, daily budget, separate append-only ledger, estimated rates
- [x] Retention and privacy: words and summaries cleared separately, export and erasure include AI conversations, reading the words needs `calls.recordings.read` and is audited, no customer words in the append-only tool record
- [x] AI hand-over or error spike alert evaluated (plan 16.2); only the database and cache alert remains for the monitoring stack
- [x] Dashboard: AI assistant, Knowledge, AI conversations and AI quality tabs in Voice Studio; AI box summary in the builder; browser test with screenshots `docs/phase-6/screenshots`
- [x] Migration 0006 (10 tables, row-level security, 4 append-only, one widened check), drift test, restore drill references, OpenAPI regenerated
- [x] Documents: `docs/phase-6/` (README, decisions D6-01 to D6-14, AI safety map, evaluation, adapters, streaming proof of concept, privacy, Bangla review sheet generated from the code), Phase 6 rows and notes in the traceability matrix, runbook, architecture, database, security, provider and API documents
- [x] 9 new test files, 87 new tests; typecheck clean (needed `--typeRoots` here because `@types/node` is not installed; the sandbox has no network)
- [ ] Install a real language model, speech recogniser and voice and pass the gate with them (AI-01, AI-03)
- [ ] Native Bangla review of `docs/phase-6/bangla-review.md` and real recorded sets (AI-02)
- [ ] Streaming proof of concept on a real provider (AI-04)
- [ ] Legal check of automated calls, disclosure and transcript storage (AI-05)

## Phase 7 checklist

- [x] Migration `0007_saas`: 19 tables in all three definitions (plans, subscriptions and events, billing usage, invoices and lines, payments, wallet, business profile, branding, verifications, caller ID approvals, invitations, account tokens, email outbox, support requests and messages, status incidents and updates); append-only history; row-level security written; drift test passes
- [x] Contracts: plans, meters and plan units, limits and features, subscription and invoice states, verification and upload limits, onboarding steps, support and status catalogs, email kinds, API changelog and versioning policy; 7 error codes; 7 permissions
- [x] Module `billing`: plan catalog with versions, subscription lifecycle with proration, usage ledger, entitlements and gates, invoices with tax, payments and prepaid wallet, gateway port with sandbox adapter and signed callback, billing job (trial, renewal, dunning, warnings), reconciliation, 40 routes
- [x] Module `onboarding`: profile with lock after verification, branding with logo checks, verification with documents and review, caller ID approval, setup checklist, platform-managed provider provisioning
- [x] Modules `invitations`, `account-recovery`, `mail`, `support`, `status`, `developer`
- [x] Gates in earlier modules (one or two lines each): workspace creation, seats, websites, live API key, live provider account, live AI, call executor, message sender, registration mail, sign-in config
- [x] Dashboard (English): Plan, Invoices and Payments tabs with sandbox payment page; setup checklist and plan banner; Business profile, Branding and Support tabs; Invitations; forgot and reset password, email confirmation, invitation page; platform pages for subscriptions, plans, invoices and payments, verification, support, status page and mail; public status page and developer portal
- [x] 49 new tests: billing 13, onboarding 7, team and recovery 5, support and status 6, gates and security 8 (role matrix over 36 workspace routes and 7 roles, platform routes, isolation, database rules), unit 3, contract 6, browser 1
- [x] Browser test found and fixed four real defects before release: sign-in config scope (500), inline style blocked by the content security policy (twice), and unnamed form fields
- [ ] Real payment gateway, real mail adapter, real prices and tax, PostgreSQL run, closing and erasing a workspace (decisions D7-01, D7-03, D7-04, D7-05, D7-12, D7-13)

## Phase 8 checklist

Part 1: provider routing and the advanced contact center

- [x] Migration `0008_scale_contact_center`: 9 new tables in all three definitions (provider_routes, contact_center_settings, contact_skills, agent_skills, disposition_codes, call_dispositions, agent_notes, wait_queue_entries, quality_reviews), row-level security, nothing existing altered
- [x] Contracts: `scale.mjs` (route strategies, purposes and limits, skill modes, disposition categories and defaults, queue defaults and limits, scorecard defaults, quality states); 6 permissions with role grants
- [x] Module `routing`: one route per environment, four strategies, member purposes, required capabilities, strict mode, dry run, health, cost comparison, advice; ranking hooked into provider selection with two optional inputs (call id, purpose); no change when no route exists
- [x] Module `contact-center`: settings, skills and skill routing, wait queue, warm transfer whisper, dispositions and notes, screen-pop, supervisor wall and callback queue, quality review and coaching, softphone session, export and erasure
- [x] Hooks in earlier modules (one to five lines each): agent candidate ordering, queue exit on transfer end, disposition gate in wrap-up, queue entry and queue turns in both call paths (fixed IVR and workflow), whisper on the transfer instruction, customer export and erasure
- [x] Provider SDK: optional `agentFeatures` and `createSoftphoneSession` (outside the seven capability keys), sandbox simulates warm transfer and a softphone session
- [x] Dashboard (English): routing panel on the Voice providers tab; Live wall, Skills, Queue and settings, Dispositions and Quality tabs; screen-pop, notes and outcome, quality inbox and browser calling card on My console
- [x] 27 new tests: provider routing 9, contact center 16, dashboard render 2; traceability test accepts P8 statuses
- [x] OpenAPI regenerated; traceability rows FT-042, FT-050, FT-070, FT-071 set to P8 partial
- [ ] Browser (Playwright) run of the new screens; PostgreSQL run of migration 0008; a provider that really offers warm transfer and browser calling
- [x] Part 2: CRM and ERP connectors, inbound webhook trigger, additional channels (below)

Part 2: connectors, the inbound webhook trigger, additional channels and the new name

- [x] Migration `0009_connectors`: 3 new tables in all three definitions (connectors, connector_requests, connector_deliveries), row-level security, nothing existing altered
- [x] Package `connector-kit` (pure): safe paths, field mapping with 11 conversions, conditions, four signature schemes, outbound templates, rule validation, 8 starter profiles with samples
- [x] Module `connectors`: create from a profile, update, pause, archive, rotate secret with grace period, public inbound address, request log with masked detail and replay, mapping test, outbound rules with retries, backoff, circuit breaker, delivery log, send again and test send; outbox subscriber for fan-out
- [x] Inbound webhook workflow trigger: engine catalog, validation, runtime match, editor form with connector and event name
- [x] Additional channels: team chat notices (connector category `chat`) and staff email copies as a third channel in notification settings
- [x] Privacy: bodies masked on view, access audited, customer erasure and retention blank them
- [x] Hooks in earlier modules (one to five lines each): retention and erasure, workflow runtime trigger match, pipeline option for non-JSON bodies on one route, app wiring and worker start
- [x] Permissions `connectors.read`, `connectors.manage`; roles checked; public route added to the pinned list of public routes
- [x] Dashboard (English): Integrations, Connectors tab (list, create dialog, Receiving, Sending, Requests received, Deliveries sent); Email section in Settings, Notifications
- [x] Rename to EZ Calling AI in every visible place through one constant on each side; technical identifiers unchanged (D8-27)
- [x] 39 new tests: connector kit 9, inbound 9, outbound 8, workflow trigger 3, security 4, email channel 1, dashboard render 2, brand 3; three tests that pinned the old trigger state were updated on purpose
- [x] OpenAPI regenerated; traceability FT-022 set to P8 partial and FT-031 to P8 done
- [ ] Live run against a real store, CRM, ERP, payment system or courier; browser (Playwright) run of the new screens; PostgreSQL run of migration 0009
- [x] Part 3: advanced analytics and optimization (below)

Part 3: advanced analytics and optimization

- [x] Migration `0010_insights`: 5 new tables in all three definitions (product_groups, insight_settings, experiments, experiment_assignments, anomalies), row-level security, nothing existing altered
- [x] Package `analytics-kit` (pure): Wilson interval, two-proportion test, sample size, best windows, retry gap advice, attempt yield, rate and value anomaly tests, volume forecast, capacity check
- [x] Module `insights`: shared facts builder (one record per call, cost from the usage ledger), funnel, products and product groups, contact time, segments, retries, agent resolution, return on calling with reliability checks, workflow comparison, recommendations, forecast, script experiments, anomalies, settings
- [x] Advice respects the contact policy first: forbidden hours removed, minimum gap as a floor, customers with their own window left out, nothing applied automatically
- [x] Script experiments: stable version per call, no early winner, safety stop, separate audited publish; one hook line in the call executor that never throws
- [x] Anomaly scan every ten minutes in the ops worker, one record and one notice per problem, closed after two clean scans
- [x] Hooks in earlier modules: one line in the call executor, one read-only pass-through in the workflows service (`segmentMatches`), app wiring; two stale banner texts in Analytics updated
- [x] Permission `insights.manage`; reading uses `analytics.read`, agent metrics use `contactcenter.read`
- [x] Dashboard (English): Analytics, Insights tab with Overview, Funnel, Products, Contact time, Segments, Retries, Agents, Return, Advice, Experiments, Anomalies, Forecast and Setup
- [x] 43 new tests: analytics kit 13, reports 6, experiments 7, anomalies 7, optimization 7, dashboard render 3. Found and fixed while testing: no advice without enough data, comparing across all waits but suggesting only allowed ones, the average to beat taken over allowed hours only, an empty window mistaken for zero spend, writes outside a transaction in the scan, forecast history starting before the first call
- [x] OpenAPI regenerated; traceability FT-070 and FT-071 set to P8 done; docs: `docs/phase-8/analytics.md`, decisions D8-28 to D8-40, database design, runbook, security, API specification
- [ ] Tuning of thresholds on real traffic; a holdout group to measure true uplift (D8-32); browser (Playwright) run of the new screens; PostgreSQL run of migration 0010
- [x] Part 4: workflow marketplace and templates, public API SDKs, regional language support (below)
- [x] Part 5: high availability and scale, final documentation, version 0.8.0 (below)

Part 5: high availability and scale, final documentation

- [x] Package `coordination`: counters, leases, cache and presence; memory driver, Redis driver with its own RESP2 client, fallback when Redis is down (each instance keeps to its share of a limit). Rate limiter and API key limits moved onto it
- [x] Sign-in and second-step lockouts moved into the database (`auth_lockouts`, migration 0012, keyed hashes): exact across instances, kept over restarts, independent of Redis (D8-62, the owner asked for the long-term option)
- [x] Instance heartbeat, drain before shutdown, load shedding (503 `OVERLOADED`), seeding under a lease, configuration rules for several instances, draining and degraded readiness answers
- [x] Module `cluster` with permission `platform.cluster.read`; dashboard Platform, Cluster tab (English)
- [x] Package `scale-kit` and `npm run scale:plan`; alert rules; HAProxy example
- [x] Fixed: generated secret key differed per instance; sandbox call ids collided between processes; 61 old type errors (typing comments only); three Phase 0 example files missing from the uploaded zip recreated, and the ignore rule that dropped them narrowed
- [x] Version 0.8.0, API changelog, OpenAPI; docs: database design, high availability and scale, decisions D8-61 to D8-68, runbook, deployment, architecture, security, traceability (FT-088), docs index, changelog, release notes, go-live checklist, load report
- [ ] PostgreSQL store; Redis and BullMQ against real servers; HAProxy and alert rules loaded; failover and load test on separate machines; daily summary tables for very large histories (D8-67)

Part 4: workflow marketplace and templates, regional language support, public API SDKs

- [x] Migration `0011_marketplace_languages`: 7 new tables in all three definitions (marketplace_listings, marketplace_versions, marketplace_installs, marketplace_reviews, marketplace_reports, workspace_languages, language_settings), row-level security on the five workspace tables, nothing existing altered
- [x] Contracts: `languages.mjs` (catalogue of 5 languages, fallback chain, language resolution), `marketplace.mjs` (kinds, categories, statuses, limits, rules), `sdks.mjs` (SDK catalogue, features, policy); permissions `marketplace.publish`, `languages.manage`, `platform.marketplace.manage`
- [x] Packages `language-kit` (English number words, prompt packs for English, Sylheti, Chittagonian and Rangpuri, platform lines, translations and coverage) and `marketplace-kit` (private-data scan with card check digit, portable workflows, settings, differences, ratings, words), both pure
- [x] Module `marketplace`: browse and filters, detail, install as draft with settings, updates next to the old copy, sharing of workflows and script packs, versions, delist, reviews, reports, platform review queue and moderation, 14 official listings seeded and versioned
- [x] Module `languages`: per-workspace languages, default and follow-the-customer setting, named review before live use (withdrawn when a prompt is published), resolution with fallback, preview, explain, workflow coverage
- [x] Hooks in earlier modules (one to ten lines each): Voice Studio per-language prompts, spoken values and speech code; call executor language; call flow translations, platform lines and AI only in Bangla; workflow engine translations (validated against the catalogue, passed through); workflows service create-from-definition; event schema language codes; skill routing for regional codes; app wiring and seeding
- [x] Public API SDKs: Node.js (tested against the real API), Python (run as a separate process against the real API), PHP (written, not run); public catalogue `GET /public/sdks`; developer portal section
- [x] Dashboard (English): Workflows, Marketplace tab; Voice Studio, Languages tab and language picker on Prompts; "Other languages" in the workflow editor; Platform, Marketplace tab; developer portal SDK section
- [x] 79 new tests: language kit 9, marketplace kit 7, languages 11, browse and install 8, publish and review 12, security 4, SDK Node 12, SDK Python and PHP 5, dashboard render 8, documents 2, browser 1 (skipped here). Found and fixed while testing: unknown translation languages passed validation, a first screen drawn before its parts existed, ties between installs made on the same instant, a classList call the small DOM does not have
- [x] OpenAPI regenerated; the pinned list of public routes gained `GET /public/sdks`; traceability notes; docs: `docs/phase-8/marketplace.md`, `languages.md`, `language-review.md` (generated: `npm run languages:review-sheet`), `docs/sdk/`, decisions D8-41 to D8-60, database design, API specification, security, runbook, integration guide
- [ ] Native speaker review of English, Sylheti, Chittagonian and Rangpuri wording; a run of the PHP SDK; Playwright run (`tests/e2e/marketplace.test.mjs`); PostgreSQL run of migration 0011; registry publishing of the SDKs (D8-60)

## Phase 5 checklist

- [x] Workflow definition schema (v1) and pure engine package `packages/workflow-engine`: catalog, validation, condition evaluator, interpreter, simulator, path explorer, layout
- [x] Triggers: API event, order status change, schedule (once, daily, weekly; segment or order audience), payment due date, manual. Inbound webhook listed as not available yet
- [x] Conditions: order status and value, product names, customer language, consent, do-not-call, segment, calling window, business open, hour and weekday, previous call outcome, attempts, retries, last key, agents available, event fields
- [x] Boxes: wait and delay, place call, voice prompt, keypad input, agent transfer, end call, retry, send SMS or WhatsApp, update order, update external system, update customer (opt-out), create ticket, schedule callback, notify staff, end. AI conversation exists but cannot be published until Phase 6
- [x] Versioning: editable draft with revision check, immutable published versions, runs pinned to their version, rollback, copy a version into the draft, promote test to live
- [x] Publish gate: validation, workspace checks, and a path check of every branch on exactly this draft
- [x] Workflow simulator on a virtual clock, with a transcript
- [x] Visual builder: palette, canvas with drag and connect, inspector, undo, tidy up, problems, simulate, checks, versions, publish
- [x] Template library: 10 templates, one per plan section 3 use case
- [x] Customer segments, saved rules, preview, delete guard
- [x] Messaging: approved SMS and WhatsApp templates, message log, sandbox adapter (live blocked until a provider exists)
- [x] Support tickets, staff notifications (inbox, alerts and incidents, optional copies)
- [x] Campaign analytics per workflow and side by side: outcomes, funnel, versions, calls, cost
- [x] Privacy: workflow runs, messages and tickets follow customer erasure
- [x] Migration 0005 (11 tables, two widened checks), drift test, OpenAPI regenerated
- [x] Browser walk-through of every Phase 5 screen, as a test: `tests/e2e/workflows.test.mjs` (templates dialog, builder, runs, segments, messages, tickets, analytics, bell, notification settings, customer timeline, priority, phone width, emoji scan); screenshots in `docs/phase-5/screenshots`. It found and fixed: the New workflow, manual run, message template and notification settings forms read the wrong property of the select helper and did not work; stale red marks in the builder after autosave; stacked filter lists; doubled step markers
- [x] Dashboard e2e test run (passes)
- [x] `docs/phase-5/decisions.md` (P5-01 to P5-21), the Phase 5 rows and notes in `docs/feature-traceability.md` (test now accepts P5 partial and P5 done), the Phase 5 section of `docs/runbook.md`
- [x] Two people on one draft in a browser (second save refused, first work kept, reload and continue), and the keyboard path for connecting boxes (Tab to an exit dot, Enter, focus on its list)
- [x] Customer interaction timeline: calls, messages, tickets and workflow runs in the customer dialog (FT-027), `customer-timeline.test.mjs`
- [x] Call priority high, normal or low on a workflow or a campaign (plan section 9, FT-058), `call-priority.test.mjs`; no migration, OpenAPI regenerated
- [x] Advanced IVR proven from ordinary boxes: language choice, two menu levels, timeout and retry, agent routing, callback request, emergency key (FT-039), `workflows-ivr.test.mjs`
- [x] Typecheck clean again: 22 typing-only fixes in the engine and the API
- [x] Voice selection and a private cache of generated audio for fixed lines, with a text to speech port and a sandbox voice (FT-037, Phase 6); a real TTS provider is still needed to judge how Bangla sounds

## Tests

`npm test`: 929 tests, 921 passing and 8 browser tests skipped here because Playwright is not installed. Run in batches here because of a time limit per command: unit and contract 361, integration 551, load 9, browser 8 skipped. The webhook breaker load scenario failed once in this phase. The retention purge test, which failed now and then (also on the previous version), was racing the scheduled purge job and is fixed in the test. Before that: 888 tests (Phase 8 part 4 added 79: language kit 9, marketplace kit 7, languages 11, browse and install 8, publish and review 12, security 4, SDK Node 12, SDK Python and PHP 5, dashboard render 8, documents 2, browser 1). Before that: 809 tests (Phase 8 part 3 added 43: analytics kit 13, reports 6, experiments 7, anomalies 7, optimization 7, dashboard render 3). Before that: 766 tests (Phase 8 part 2 added 39: connector kit 9, connectors inbound 9, outbound 8, workflow trigger 3, security 4, email channel 1, dashboard render 2, brand 3). Before that: 727 tests (Phase 8 part 1 added 27: provider routing 9, contact center 16, dashboard render in Node 2). Before that: 700 tests, all passing with Playwright available (Phase 7 added 49: billing 13, onboarding 7, team and account recovery 5, support, status and developer data 6, gates, role matrices, isolation and database rules 8, unit 3, contract 6, browser 1. Phase 6 added 87: AI text and guards 14, understanding, evaluation and streaming 19, streaming judge script 4, adapter contract 10, provider speech 5, documents 4, AI calls 18, AI administration 12, browser 1; it also changed a few existing checks on purpose: the AI box is available, 11 templates, the AI alert is evaluated, the traceability statuses). Earlier note: 564 tests, all passing with Playwright available (Phase 5 finishing round added 9 over the 555 of the first Phase 5 round: browser test 1, advanced IVR 4, customer timeline 1, call priority 3; the Phase 4 note that follows was written before Phase 5) (Phase 3 had 387; Phase 4 added 87: 63 in the first round including a browser run, 24 in the second: restore drill 7, migration rollback gate 4, load and resilience 8, launch acceptance 5) (set `PLAYWRIGHT_PATH` to the playwright `index.mjs` file, not the folder; without it the four browser tests are skipped). Phase 2 had 261. Phase 0 tests: 58. Phase 1 added 121 (179 in total). Phase 2 added 82: unit tests for signing, API keys, URL guard, worker guard and documented code snippets; integration tests for key management, ingestion and webhook delivery; contract tests for the event contract, order lifecycle code and extended database drift; one Chromium end-to-end test. Also green: `npm run lint`, `npm run typecheck` (needs `@types/node`, from `npm install`; checked here with `--typeRoots`), `npm run migrations:check`.

## Decisions

| Date | Decision | Reason |
|---|---|---|
| 2026-11-22 | Phase 0 tooling is dependency-free Node (ES modules, `node:test`) | Build environment has no network access; keeps Phase 0 runnable anywhere |
| 2026-11-22 | English-only UI replaces the plan's "Bangla and English localization" item (section 12.4) | Owner instruction: UI and UX fully English. Voice, replies and AI training stay Bangla. Code will keep text in resource files so localization can be added later |
| 2026-11-22 | Order stays CONFIRMATION_PENDING when retries are exhausted (proposed default, OD-03) | Plan does not define it; avoids inventing a state. Needs owner confirmation |
| 2026-11-22 | Order lifecycle kept as JSON spec; the server-side state machine is built in Phase 1 and 3 | Avoids writing throwaway code in Phase 0 |
| 2026-11-22 | Webhook HMAC helper lives in provider-sdk for now | Reused by the capture server; may move to contracts or validation in Phase 2 |
| 2026-11-23 | Owner confirmed OD-01 to OD-11; quiet hours changed to 23:00 to 07:00 (OD-04) | Owner instruction; legal confirmation (C-13) still pending |
| 2026-11-23 | Phase 1 built on dependency-free Node (no NestJS, Next.js, Prisma client or BullMQ running) | No network access to install or test them; module boundaries, ports and a swap path keep the plan reachable. Owner to decide when network is available whether to add adapters or port to the frameworks |
| 2026-11-23 | Platform super admin has platform permissions only, no implicit workspace data access | Least privilege; plan does not define it |
| 2026-11-23 | Non-members receive 404 for workspace routes | Prevents discovering other tenants' workspaces |
| 2026-11-23 | First account becomes platform administrator (registration mode `bootstrap` by default) | Private deployment first; self-service registration is `open` mode for the SaaS release |
| 2026-11-23 | Owners, admins and platform administrators must enable two-step verification before using privileged features | Plan 15.1 "MFA for owner/admin"; enforced by policy, cannot be disabled in staging or production |
| 2026-11-23 | Members are added by email to existing accounts; no email verification or reset yet | No mail provider; invitations are Phase 7 |
| 2026-11-23 | Production start refuses non-durable store and queue drivers | Prevents data loss by accident; `ALLOW_NON_DURABLE_STORE` is an explicit dry-run override |
| 2026-11-26 | Website events that are not valid order transitions are recorded with applied=false and the platform state is unchanged; website label kept as external_status (P2-01) | Platform state must never become invalid; the website owns its own truth |
| 2026-11-26 | Website may report order.cancellation_requested (CANCELLATION_REQUESTED only); order.cancelled completes it (P2-02) | Plan 11.1 "cancel or request cancellation"; key decision 7 |
| 2026-11-26 | Invalid phone number: order accepted and flagged, no call attempted later (P2-03) | Do not lose business data for a typo |
| 2026-11-26 | Inbound request signing is optional per website; API key always required (P2-04) | Plan 4.2 "REST API / signed event" |
| 2026-11-26 | Strict event schemas refuse unneeded fields (P2-05) | Plan 11.4 data minimisation |
| 2026-11-26 | Webhook retry 8 attempts, 30 s base doubling; 410 disables endpoint; circuit breaker after 10 failures; tests never retry (P2-07) | Plan 4.2 and 7.3; all configurable |
| 2026-11-26 | API usage counters buffered in memory, flushed each minute (P2-08) | Avoid a write per request; no event is ever lost, only up to a minute of counters on a crash |
| 2026-11-26 | Webhook worker app refuses in-process queue and store drivers | A second process would see no jobs and could corrupt the file store |
| 2026-11-26 | Version 0.2.0 | New public API |
| 2026-11-29 | The test environment only uses the sandbox, the live environment never does (P3-01) | A test order must never dial a real phone |
| 2026-11-30 | Owner decisions D-P4-01 to D-P4-05 (caps 4 and 12, callback 60 minutes, greeting, opt-out, checkout wording defaults) | Owner instruction; see docs/phase-4/decisions.md |
| 2026-12-01 | Automatic data purging is off until the owner turns it on (P4-01) | Irreversible, legal periods unconfirmed |
| 2026-12-01 | Version 0.4.0 | New public API |
| 2026-12-02 | Proposed backup targets (1 hour, 60 minutes), encrypted backups, restore never onto existing data, drill never starts workers (P4-12 to P4-14) | Owner has not set targets; see docs/phase-4/decisions.md |
| 2026-12-02 | Migration gate refuses renames, new NOT NULL columns without a default and type changes unless `-- allow-breaking` is written (P4-15) | Plan 18 rollback plan |
| 2026-12-02 | Launch acceptance is a file tied to the plan by a test; none of RN-01 to RN-11 is marked done without evidence (P4-16) | A checklist that can drift gives false comfort |
| 2026-12-02 | Advanced contact center stays in Phase 8 (P4-17) | Plan phase table; media and WebRTC parts need a chosen provider |
| 2026-12-02 | Twelve existing type errors in Phase 4 code fixed with typing comments only; typecheck is clean again | No behaviour changed |
| 2026-11-29 | Campaigns start as drafts and need an active provider account to activate (P3-02) | Nothing is dialed by accident |
| 2026-11-29 | Order confirmation is not "essential" by default; any opt-out blocks it (P3-03) | Conservative reading of plan 8.2; legal review can change it per campaign |
| 2026-11-29 | No consent data on the order: the order itself is the recorded basis; `customer.consent.transactional = false` blocks the call (P3-04) | Plan 4.4; OD-08 wording still open |
| 2026-11-29 | A provider timeout is reconciled with the provider, never retried blindly (P3-07) | Plan 6.3 |
| 2026-11-29 | Prompts with order details are always text-to-speech; recordings only for prompts without personal data, served by 10 minute signed links (P3-10) | Plan 4.6 |
| 2026-11-29 | The confirmation workflow starts in the same transaction as the order event (P3-12) | An order is never left without its call |
| 2026-11-29 | Pause, emergency stop, budget, holidays and customer window built in Phase 3 (P3-14) | Pre-call checks E-06 to E-10 need them |
| 2026-11-29 | Version 0.3.0 (P3-16) | New public API |
| 2026-12-11 | Two modes: SAAS_MODE=private (no gates, internal plan) and saas (plans, quotas and verification enforced) (D7-00) | Existing behaviour and all earlier tests are unchanged |
| 2026-12-11 | Plans are versioned, never edited; subscribers keep their version (D7-01) | A price change never surprises a customer |
| 2026-12-11 | Unpaid accounts are restricted, not locked out: live calling off, dashboard open, payment lifts it (D7-07) | The owner can always pay or export |
| 2026-12-11 | Only sandbox mail and payment adapters; manual payments are the real path until a gateway is chosen (D7-04, D7-05) | No provider chosen |
| 2026-12-11 | Version 0.7.0 (D7-17) | New public API |
| 2026-12-15 | Phase 8 is built in parts, each with the suite green and a zip (D8 series, `docs/phase-8/decisions.md`) | Phase 8 covers nine plan items and is too large for one safe step |
| 2026-12-15 | A route only orders and filters accounts; failover rules of Phase 3 stay as they are (D8-02) | A customer is never called twice |
| 2026-12-15 | The wait queue uses say and key collection only, off by default (D8-06, D8-07) | Works on every provider and changes nothing until switched on |
| 2026-12-15 | No version bump in the parts; 0.8.0 and the public changelog entry come when Phase 8 is complete (D8-18) | Interim zips are not releases |
| 2026-12-17 | A connector maps requests to standard events and uses the events service; no parallel path (D8-19) | Every guarantee of the events API applies |
| 2026-12-17 | Named profiles only for WooCommerce and Shopify, both marked unverified (D8-20) | No vendor account was available to check a payload |
| 2026-12-17 | Additional channels: team chat notices and staff email; no customer email, Messenger or Telegram (D8-24) | Customers have no email in the platform; other channels need accounts |
| 2026-12-17 | Product renamed EZ Calling AI in visible text; identifiers unchanged (D8-27) | Renaming identifiers would break integrations |
| 2026-12-18 | Insight advice is never applied and the contact policy is applied before it (D8-28, D8-29) | Optimization must not override consent, limits, quiet hours or customer preference |
| 2026-12-18 | Product categories are defined by the workspace as product groups, not added to the order event (D8-31) | Changing the event contract would force every website to change |
| 2026-12-18 | Return on calling is withheld when revenue data is unreliable, and is attributed value, not uplift (D8-32) | A precise-looking figure on missing amounts misleads; no holdout group exists |
| 2026-12-18 | Script experiments judge confirmed share of answered calls, show no winner early, stop themselves when clearly worse, and never publish (D8-33, D8-34) | Fair tests, limited harm, the decision stays with a person |
| 2026-12-21 | Installing from the marketplace always creates a draft; nothing is published or started (D8-42) | The installing workspace is responsible for what its customers hear |
| 2026-12-21 | A shared workflow carries no private data and none of the workspace's own settings; public listings are reviewed by people (D8-45 to D8-47) | Nothing private leaves a workspace; sharing sends business logic outward |
| 2026-12-21 | All marketplace listings are free (D8-41) | Paid listings need a payment arrangement and legal terms |
| 2026-12-21 | Regional wording is read by the standard Bangla voice and used in live calls only after a named review; changing it withdraws the review (D8-52, D8-53) | No provider offers those voices; no native speaker has read the wording |
| 2026-12-21 | The AI assistant stays Bangla only; other languages take the keypad menu (D8-55) | Owner instruction: AI training in Bangla |
| 2026-12-21 | SDKs: Node.js, Python and PHP for the integration API only, one idempotency key per write reused by retries, no default base URL, preview 0.1.0 (D8-58 to D8-60) | Safe retries; the production address and registry names are not known |

## Risks and blockers

| Item | Impact | Owner |
|---|---|---|
| Real-network provider test needs handsets, a provider account and a public HTTPS endpoint | Blocks the Phase 0 exit gate and Phase 3 | Project owner |
| Caller ID for Bangladesh mobiles may be restricted for internet-routed calls (L-01) | Could reject candidate providers | Provider test T-A02, T-A03 |
| Build environment has no network access | Phase 1 ran without NestJS, Next.js, Prisma and BullMQ; adapters, Docker and CI are unverified until access is enabled | Project owner |
| PostgreSQL migration, row-level security and Prisma schema are untested against a real database | Tenant isolation is proven in application code and tests only; database enforcement is unverified | Phase 1 follow-up |
| Lockout, rate-limit and failed-key counters are in memory | Reset on restart and not shared between instances; needs Redis before running more than one API instance | Phase 3 (with the shared queue and cache) |
| Migration 0002, the standalone webhook worker and https delivery are unverified | Row-level security for the new tables, key lookup function and worker policies are written SQL only; worker cannot run on in-process drivers | Project owner (network access) |
| No retention or deletion policy for events, orders and delivery history | Personal data (names, phones) accumulates without a limit | Project owner decision, then Phase 3 and 4 |
| Regulatory position for automated calls in Bangladesh unknown | Launch risk | Legal advisor |
| No real call has been placed; no live provider adapter | The exit criterion of Phase 3 (works on real mobile networks) is not proven; caller ID, Bangla audio, keypad and transfer behaviour are unknown | Project owner (Phase 0 test), then one adapter file |
| Migration 0003, the partial unique index and row-level security are untested against PostgreSQL | One active call per order is enforced by code only until then | After network access |
| The restore drill has only been run on the file store | A restore of PostgreSQL data (the production store) is unproven | Developer, after network access (RN-05) |
| The daily budget is a soft limit: calls in flight can push spending past it by up to the number of simultaneous calls times one call's cost | Spend can exceed the budget slightly | Keep the concurrency limit low if the budget must be tight |
| The in-memory store copies all tables per transaction, so load timings grow with data and are not capacity figures | Capacity is unknown until the staging stack runs | Developer (RN-10) |
| Bangla prompts and number words are unreviewed | Customers could hear wrong or awkward wording | Native speaker |
| No messaging provider is connected, so live SMS and WhatsApp are blocked and the sandbox adapter is the only one tested | Workflows that send messages cannot reach customers in the live environment | Project owner (provider choice), then one adapter file |
| TTS provider and voice selection, and a cache of generated audio, are not built (FT-037) | Voice Studio offers recordings and text for the sandbox voices only | Project owner (Phase 0 provider test) |
| No alert rule for workflow failures; a failed run only puts a warning in the bell of the owner, admins and campaign managers | A failing workflow can go unnoticed if nobody opens the dashboard | Developer, decision P5-11 |
| Call priority has no aging (P5-20) | A steady stream of high priority calls can keep a low priority call waiting | Developer, if it is seen in practice |
| Message templates are not scanned for card numbers, passwords or one-time codes | Staff could store a secret in message text, which is kept in the message log | Developer, if wanted |
| Only sandbox language model, speech recogniser and voice exist; the evaluation sets are drafts written with the sandbox rules | The 100 percent result proves the pipeline, not how well a real model understands real callers; live use is blocked in code until a real model passes the gate | Project owner (AI-01, AI-02, AI-03) |
| The streaming proof of concept has not been measured | Real-time two-way conversation is unproven; the assistant works in turns | Project owner (AI-04), needs a streaming provider |
| Bangla lines, spoken variants and test utterances of the assistant are unreviewed | Customers could hear awkward wording; regional speech may be misread | Native speakers (`docs/phase-6/bangla-review.md`) |
| Identity check is the last four digits of the order number | Someone holding the order number passes it; it only gates reading an order, never changing one | Decision D6-06; add a second factor if a business needs it |
| Transcript storage and the disclosure wording have no legal sign-off | Launch risk for AI calls | Legal advisor (AI-05) |
| AI cost rates are estimates | Budgets and cost per resolution are approximate until provider invoices are reconciled | Project owner (AI-06) |
| Prices, quotas and tax rate are placeholders | A customer could be charged the wrong amount if launched unchanged | Project owner (D7-01, D7-03) |
| No payment gateway and no mail adapter | Customers cannot pay online or receive invitations and password reset emails; SAAS_MODE=saas refuses to start in staging and production on the sandbox mail adapter | Project owner (D7-04, D7-05) |
| Migration 0007 and its row-level security are untested against PostgreSQL; the wallet and invoice numbers need row locks and a sequence before two API instances run | Money could be double-spent or numbered twice under concurrent requests | Developer, with the PostgreSQL run (D7-13) |
| No live provider exists, so the live call gates are tested on the call path with the input a live call would carry, not with a real call | Gate behaviour on a real call is unproven | Project owner (Phase 0 provider test) |
| Closing a workspace and erasing its data is not built | A cancelled customer's data stays | Project owner (D7-12) |
| Routing, queue, warm transfer and softphone are proven against the sandbox only | Real providers may behave differently (hold, whisper, session) | Project owner (Phase 0 provider test), then adapter work |
| Queue announcements and the estimate wording are unreviewed Bangla (D8-08, D8-09) | Customers could hear awkward wording | Native speaker |
| A waiting caller is handed over only when the platform looks again (every 10 to 120 seconds) | A caller can wait up to one interval after an agent becomes free | By design (provider only answers when it calls back) |
| New dashboard screens have not run in a browser here | Layout, colour and focus order of Phase 8 screens are unchecked; they were rendered in Node with a small DOM only | Developer, Playwright run (`tests/e2e`) |
| Migration 0008 and its row-level security are untested against PostgreSQL | Tenant isolation of the new tables is proven in application code only | Developer, after network access |
| Connector starter profiles for WooCommerce and Shopify follow public documentation and have not been run against a live store; the other profiles are generic shapes | A real system may send different field names or signatures | Project owner: one live test delivery per system, then fix the rules (D8-20) |
| Migration 0009 and its row-level security are untested against PostgreSQL | Tenant isolation of the new tables is proven in application code only | Developer, after network access |
| Staff email copies reach nobody until a real mail adapter is registered | A critical notice may be missed outside the dashboard | Project owner (D7-05 mail provider) |
| Insight thresholds (minimum calls, sensitivity, 3 percent yield, four times cost, forecast band) are defaults proven on the sandbox and synthetic history | Advice may be too cautious or raise too many notices on real traffic | Project owner and developer, after a few weeks of live calls (D8-30, D8-35) |
| There is no group of customers who are not called, so return on calling is attributed value, not extra revenue | The platform cannot say how many confirmations calling really caused | Project owner (D8-32) |
| Migration 0010 and its row-level security are untested against PostgreSQL | Tenant isolation of the new tables is proven in application code only | Developer, after network access |
| Insight views read the call tables directly | Very large histories (millions of calls) would need a daily summary table | Developer, with Phase 8 part 5 |
| Typecheck cannot run here (no Node type definitions, no network) | Type errors in new code would not be caught | Developer, after network access |
| English, Sylheti, Chittagonian and Rangpuri wording was written without a native speaker (`docs/phase-8/language-review.md`) | Customers could hear awkward or wrong wording; regional wording is also read by the standard Bangla voice | Native speakers; the live gate needs a named review (D8-53) |
| The PHP SDK has not been run (no interpreter) and the SDKs have not been used against a live website | A mistake in the PHP client would show only in use | Developer or the owner's PHP developer |
| Migration 0011 and its row-level security are untested against PostgreSQL | Tenant isolation of the new tables is proven in application code only | Developer, after network access |
| The marketplace private-data scan is pattern matching and community listings are judged by people reading wording | Something harmful could pass if it matches no pattern and the reviewer misses it | Platform team (reviewers), legal advisor for terms between businesses |
| Waiting-queue announcements and the whisper to an agent are Bangla only | A caller in English or a regional variety hears Bangla while queued | Developer, if queues are used for those languages |
| PostgreSQL store is not built | Several instances, and durable production use, are not possible yet | Developer, after network access |
| Redis coordination and queue not run against a real server | High availability is proven only in simulation | Developer, after network access |
| `docs/phase-0/data` example files were recreated from the scripts that read them | Any real figures typed into the old copies must be re-entered | Project owner |
| One timing-dependent load scenario (webhook breaker), failed once | A CI run may fail without a real fault | Developer |


## Next

Phase 4 is built; its exit gate stays open until `docs/phase-4/launch-acceptance.md` has every RN item done. The two things that unblock most of it are yours: the real-network provider test (RN-01, RN-02, RN-03) and a machine with network access for PostgreSQL, Redis and S3 (RN-04, RN-05, RN-10). Phase 5 (advanced workflow platform: workflow definitions, versioning, conditions, wait nodes, multiple triggers and actions, simulator, visual builder, campaign analytics, template library, and the notify action that alert notifications wait for) is next in the plan.

Your decisions needed (defaults are in place, see `docs/phase-4/decisions.md`): backup targets (P4-12), whether agent notes, dispositions and skill routing should come before Phase 8 (P4-17), who watches the dashboard and who is called at night (RN-07), the retention periods (P4-01), and the compliance answers C-01 to C-18.

Phase 5 is built and tested against the sandbox. Everything in the plan for Phase 5 is built except the items listed in `docs/phase-5/README.md` under What is not done (TTS provider and voice choice, a real messaging provider, an AI conversation box that waits for Phase 6). Your decisions needed (defaults are in place, see `docs/phase-5/decisions.md`): whether low priority calls should wait without limit behind high priority ones (P5-20), whether a workflow failure should raise an alert as well as a notice (P5-11), and which SMS and WhatsApp provider to use (P5-08). The next phase in the plan is Phase 6, the AI voice agent.

Phase 6 is built and tested against sandbox models. Everything in the plan for Phase 6 is built except what needs things this environment does not have: a real language model, speech recogniser and voice (AI-01), native Bangla review and real recorded evaluation sets (AI-02, AI-03), a streaming provider measurement (AI-04), a legal check (AI-05) and real cost rates (AI-06). They are listed with reasons in `docs/phase-6/README.md`. The platform will not let the assistant speak to live customers until a real model passes the gate, so these cannot be skipped by mistake.

Suggested order for you: choose the language model and speech vendors and install adapters (`docs/phase-6/adapters.md`); have native speakers review the Bangla sheet; run the evaluation in the test environment with staff calling in; then run the streaming proof of concept if real-time conversation is wanted. Phase 7 (multi-business SaaS) can start in parallel: nothing in it depends on the AI vendors.

Phase 7 is built and tested against the sandbox. Everything in the plan for Phase 7 is built except what needs things this environment does not have or decisions only you can make: a real payment gateway and mail adapter, confirmed prices, quotas and tax, closing a workspace, and a PostgreSQL run (`docs/phase-7/README.md`, What is not done, and `docs/phase-7/decisions.md`).

Suggested order for you: set the prices, trial and tax (D7-01 to D7-03); choose the payment and mail providers (D7-04, D7-05); decide support targets and who answers the queue (D7-15); decide how long a cancelled customer's data is kept (D7-12). Then Phase 8 (scale and ecosystem).

Phase 8 parts 1 and 2 are built: provider routing and failover, the advanced contact center, and connectors with the inbound webhook trigger and extra channels, tested against the sandbox (`docs/phase-8/README.md`, `docs/phase-8/connectors.md`). Next is part 3: advanced analytics and optimization. Your input on part 2: which real systems you connect first (D8-20), whether customer email or another channel is wanted (D8-24), and one live test delivery per system. Your decisions in `docs/phase-8/decisions.md` (D8-04 health weights, D8-08 and D8-09 queue wording and review, D8-14 wrap-up grace period) have working defaults.

Phase 8 part 3 is built: advanced analytics and optimization (`docs/phase-8/analytics.md`). Your decisions: whether to run a holdout group to measure true uplift (D8-32), the default anomaly sensitivity and who gets the notices (D8-35), and the minimum data advice needs (D8-30). Next is part 4: workflow marketplace and templates, public API SDKs, regional language support; then part 5: high availability and scale, final documentation and version 0.8.0.

Phase 8 part 4 is built: the workflow marketplace, regional language support and the public API SDKs (`docs/phase-8/marketplace.md`, `docs/phase-8/languages.md`, `docs/sdk/README.md`). Your input: have native speakers read `docs/phase-8/language-review.md` and record the review on the Languages tab before any regional variety is used in live calls (D8-53); choose package names and registries for the SDKs (D8-60); decide whether paid listings are ever wanted (D8-41); and have the PHP SDK run by someone with PHP. Next is part 5: high availability and scale, final documentation and version 0.8.0.

Phase 8 is built in all five parts (version 0.8.0). There is no further phase in the plan. What remains is in `docs/release/go-live-checklist.md`. Suggested order: the real-network provider test (yours), then on a machine with network access the PostgreSQL store, Redis, object storage and a live provider adapter. Your decision on part 5 still open: the starting limits (D8-65). Behaviour while Redis is down (D8-62) is decided and built.

## Dashboard redesign (2026-12-22)

Overview restyled to the owner's reference and logo: floating icon rail (opens on hover or focus), hero, four stat cards, 7/30/90 day chart, live calls, flow builder, recent activity. All earlier sections stay below. Files: `dashboard.css`, `lib/dash-ui.js`, `pages/overview.js`, `lib/icons.js` (logo), `index.html`.
Left out from the reference: custom date range, global search, agent performance ring, plan badge, in-card mute/hang-up/keypad. Robot art is cropped from the reference image; replace with a clean export before launch.
Tests: no-emoji, lint, brand and dashboard integration tests pass. Not yet viewed in a real browser.

## CI fix (2026-12-23)

The first GitHub Actions run failed: `cache: npm` needs a lock file and the project has none. The cache setting is removed. CI and `engines` now use Node 22, because Node 20 cannot expand the test glob.
Browser tests then showed three failures, now fixed: the icon rail covered page content and squeezed the workspace name (both from the redesign), and inline style attributes were blocked by the content security policy in provider routing (older; the same fix applied in contact centre).
Local results on Node 22: lint, typecheck (TypeScript 6.0.3, CI installs 5.x), migration gate and OpenAPI check pass; 921 tests pass, 8 skipped without Playwright; browser tests 8 of 8 pass with it. Docker build job not run.
Later: commit `package-lock.json` and restore npm caching.

First full run on GitHub Actions (2026-12-23): verify passed (921 tests, 8 skipped), container-scan passed, browser 928 of 929. The one failure was a timing race in `tests/e2e/saas.test.mjs`: the test could type the email into the sign-in page before the reset page had drawn. It now waits for the reset page heading. Reproduced with a delayed route change and confirmed fixed locally; not yet re-run on GitHub.

Demo hosting (2026-12-23): added `render.yaml` (Render free plan, API and dashboard in one service). Smoke-tested locally with the same settings: home page, readiness, sign-up and sign-in work in staging mode. Not yet deployed on Render. Data is erased on restart, and calls still use the sandbox provider.
