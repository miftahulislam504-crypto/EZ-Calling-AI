# Architecture

Plan references: sections 7, 8, 19. Status: Phase 1 foundation.

## Shape

A modular monolith. One API process holds the domain modules; the dashboard is a separate small server that serves the browser app and proxies `/api` to the API, so the browser talks to a single origin (simple cookies, CSRF and CSP). Workers are separate processes in the plan; until PostgreSQL and Redis adapters exist the maintenance job runs in the API process through the same queue port.

```text
Browser --> Dashboard server (static app, contracts, /api proxy)
                |
                v
             API process
   request pipeline (correlation id, headers, CORS, rate limit, CSRF, auth, validation, tenant guard)
                |
   modules: audit | users | businesses | members | auth | permissions | observability
                |
   ports: Database (transactions, tenant rules)  Queue (jobs, retry, dead letters)
                |                                  |
     memory / file store (today)           memory queue (today)
     PostgreSQL via Prisma (target)        BullMQ on Redis (target)
```

## Technology versus the plan

The plan names NestJS, Next.js, Prisma and BullMQ. Phase 1 was built where npm packages could not be installed, so these were **not** used or run. What exists instead is dependency-free Node with the same boundaries, chosen so the swap is mechanical:

| Plan choice | Phase 1 implementation | Swap path |
|---|---|---|
| NestJS modules | `apps/api/src/modules/*` with service, routes and `index.mjs` per module; cross-module calls only through `core.services` (enforced by lint) | Each module becomes a Nest module; services become providers; route objects become controllers with the same permission metadata |
| Next.js dashboard | Static single-page app in `apps/dashboard/public`, DOM built with a safe `h()` helper, strict CSP | Pages map one to one to Next.js routes; `packages/contracts` is shared as is |
| Prisma and PostgreSQL | `Database` port with an in-memory and a durable-file adapter; `prisma/schema.prisma` and `0001_foundation/migration.sql` written and drift-tested | Implement the port with Prisma; run each request in a transaction that sets `app.business_id` and `app.user_id` for row-level security |
| Redis and BullMQ | `QueueDriver` port, memory driver (tested), BullMQ driver written but not run | Install `bullmq`, run the shared queue behaviour tests against Redis |
| OpenTelemetry, Sentry | Structured logs with correlation id, Prometheus metrics, an error-reporter port | Attach transports; no caller changes |

The API refuses to start in staging or production with the non-durable drivers unless `ALLOW_NON_DURABLE_STORE=true` is set for a throwaway dry run.

## Request pipeline

`apps/api/src/http/pipeline.mjs`, in order:

1. Correlation id (accepted only if it is a plain identifier) and request context for logs and audit entries
2. Security headers, CORS allow-list, preflight
3. Route match (404 or 405)
4. Rate limit per client and bucket (authentication routes use a stricter bucket)
5. Origin and `Sec-Fetch-Site` check on every state-changing request
6. Session authentication (HttpOnly cookie, hashed token, idle and absolute expiry); CSRF token on state-changing requests; forced password change gate
7. Strict body, query and path validation (unknown fields rejected)
8. Tenant guard and permission check (`permissions.authorize`), including the two-step verification policy
9. Handler
10. Error envelope (no stack traces), metrics and one structured log line

## Modules

| Module | Owns |
|---|---|
| audit | Append-only hash-chained log, verification, PII access logging |
| users | Accounts, password policy, platform administration of users |
| businesses | Workspaces, timezone and locale, suspension |
| members | Membership, role assignment rules, last-owner protection |
| auth | Registration, sign-in, lockout, sessions and devices, two-step verification, password change |
| permissions | Role and permission evaluation, tenant guard, MFA policy |
| observability | Health, metrics, system status |
| websites | Registered websites and apps, request signing secrets |
| api-keys | Issue, rotate, revoke and authenticate keys, usage metering, per-key rate limits |
| outbox | Transactional outbox and its relay |
| dead-letters | Failed events and deliveries, replay and dismissal |
| events | Inbound event validation, idempotency, event log, replay |
| orders | Order mirror, lifecycle state machine, platform transitions |
| webhooks | Endpoints, signed delivery, retries, circuit breaker, sweeper, test sender |
| integrations | Health summary, developer catalog, connection check |

Module boundaries are checked by `scripts/lint.mjs`: a module may not import another module or the storage layer, and shared packages are reached through `common/platform.mjs`.

## Tenant model

Every business route carries `:businessId`. Router registration fails at startup if such a route has no permission. The guard returns 404 (not 403) to non-members so workspaces cannot be discovered. Tenant-owned tables carry `business_id`, unique constraints include it, and `business_id` cannot be changed. PostgreSQL row-level security is written in the migration for `business_members` and `audit_logs`. The platform administrator has no implicit access to workspace data.

## Integration flow (Phase 2)

```text
Website --API key--> POST /events, /orders
   |  authenticate (hash lookup, scope, rate limit) -> verify signature (optional) -> validate -> idempotency
   v
 one transaction:  external_events row + orders / order_events  (+ dead letter if processing fails)

Platform change (for example order confirmed by the customer)
   v
 one transaction:  orders / order_events  +  outbox_events row
   v
 outbox relay (after commit, and every 5 s as a safety net)
   v  fan-out, idempotent per event and endpoint
 webhook_deliveries (pending)  --queue job-->  webhook worker
   v
 sign (HMAC, two signatures while rotating) -> POST with SSRF-safe client -> record attempt
   v success: delivered | failure: retrying with exponential backoff | exhausted or 410: dead + dead letter
```

PostgreSQL is the source of truth. Each delivery row carries its own attempt count and next attempt time; a queue job only triggers an attempt, and a sweeper re-triggers lost jobs and releases attempts interrupted by a crash. A job carries the attempt number, so a duplicate job does nothing.

## Workers

Queue consumers (outbox relay, webhook delivery, sweeper, usage flush) start with `app.startWorkers()`. By default the API process does it. With `RUN_WORKERS_IN_API=false` the API only records and enqueues, and `apps/webhook-worker` runs the consumers from the same codebase. A separate worker needs a shared queue and database, so it refuses to start on the in-process drivers (see `apps/webhook-worker/src/guard.mjs`).

## State machines

The order state machine is built (`packages/contracts/src/order-lifecycle.mjs`, identical to `docs/phase-0/specs/order-lifecycle.json`, checked by test). The website drives its transitions through events; the platform drives the others through `orders.transition()` (used by the voice workflow in Phase 3). Call, workflow and agent state machines start in Phase 3 and 5.

## Voice layer (Phase 3)

```text
order event -> events.project (one transaction) -> calls.onOrderProjected -> call + job (SCHEDULED) , order CONFIRMATION_PENDING
scheduler tick -> due jobs -> queue calls.execute -> claim (lease) -> checks E-01..E-10 -> pin prompts -> attempt row
   -> provider adapter createOutboundCall (outside the transaction)
provider callback -> providers.handleWebhook (verify, normalise) -> calls.processProviderEvent (dedupe, state machine, IVR plan)
   -> instructions returned in the HTTP response (say, play, collect key, transfer, hang up)
decision -> orders.transition (confirm or cancellation request) -> outbox -> signed webhook to the website
```

Modules added: `customers`, `contact-policy`, `voice-studio`, `providers`, `campaigns`, `usage`, `calls`. The calls module is split into state helpers, workflow, executor, processor and a pure IVR plan. No module imports another; they use `core.services`. The only edits to earlier modules are one line in event ingestion and one in dead-letter replay.

Rules the code keeps: provider callbacks never write a state, they become triggers on one transition table; the claim of a job is the lock; a provider request is made outside any database transaction and its failure is classified (not created, rejected, unknown); an unknown result is reconciled before anything is retried; history tables are append-only.

## AI voice layer (Phase 6)

```text
 provider                              apps/api: calls.flow                       modules/ai-agent                       packages/ai-agent (pure)
 ---------                             ---------------------                       ----------------                       -------------------------
 call answered  ----------------------> workflow engine reaches AI box -----------> begin(): agent on? budget? provider can listen?
                <-- say(opening) + listen                                                  opening line (fixed)
 speech.collected (text, confidence) -> handle() ----------------------------------> onSpeech(): secrets out, steering refused,
                                                                                       platform rules, model proposes,           guard.mjs, tools.mjs, nlu.mjs
                                                                                       platform decides, tool runs (server),     sandbox-llm.mjs / real adapter
                                                                                       reply checked, numbers spoken as words    knowledge.mjs, spoken-numbers.mjs
                <-- say(reply) + listen  (or hand over / finish)  <------ plan ------- result: completed | handoff | no_response | unavailable
 engine continues: keypad menu, agent transfer, or the fallback path
```

The assistant is a step inside a workflow call, not a separate call path. It adds one instruction to the provider contract (`listen`) and two events (`speech.collected`, `speech.timeout`). If it cannot start, or the model fails, the workflow follows its "AI not available" exit. The language model, speech recogniser and voice are adapters behind ports with contract tests; sandbox adapters ship, real ones are installed with `services.aiAgent.setAdapters()` and must pass the evaluation gate (`docs/phase-6/adapters.md`). Details and decisions: `docs/phase-6/`.

## High availability and scale (Phase 8 part 5)

The API keeps no business state in memory, so instances can be added behind a load balancer. State that must be the same everywhere and lives only for a short time goes through the coordination port (`packages/coordination`: memory or Redis). PostgreSQL remains the source of truth and Redis also carries the job queue. Each process reports itself; `GET /admin/cluster` collects the view. See `docs/phase-8/high-availability-and-scale.md`, which also states that the PostgreSQL store is still to be built.
