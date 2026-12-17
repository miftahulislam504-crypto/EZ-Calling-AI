# Phase 2: Integration and Event Layer

Exit criterion from the plan: a custom website reliably sends order events and receives status updates.

**Status: deliverables built and tested; exit gate OPEN.** A website can register, get keys, send orders and events, and receive signed webhooks, with retries, replay and a health view, all verified end to end including in a real browser. The gate stays open for the same infrastructure reasons as Phase 1: the PostgreSQL migration, the shared queue and a worker running in its own process could not be run here (no network, no Docker). Also, the platform-to-website events for calls cannot exist until the voice workflow (Phase 3); the delivery path for them is built and proven with the two order events and the test sender.

## What was built

| Plan item (section 20, Phase 2) | Result |
|---|---|
| Website registration | Websites per workspace with a type, optional address, active or disabled state and an optional signed-request requirement; a disabled website blocks all its keys and pauses its deliveries |
| API key and signing secret | Keys `vap_test_...` and `vap_live_...`: shown once, only the hash stored, scopes, expiry, per-key rate limit, revoke, rotation with a grace period, last-used tracking. Signing secrets for websites (inbound) and for each webhook endpoint (outbound), sealed at rest, rotatable with an overlap window |
| Order and event API | `POST /events`, `POST /orders`, `PATCH /orders/{id}`, `POST /orders/{id}/cancel`, `GET /orders/{id}`, `GET /integrations/health`; 74 operations in `docs/openapi.json` |
| Event schema validation | Standard envelope (all plan section 4.3 fields), schema version, strict payloads per event type, 15 inbound event types, future-timestamp check |
| Idempotency | Same key and content returns the original result; different content is a 409; retried failed events are processed; concurrent duplicates handled by constraint |
| Transactional outbox | Domain change and outbound event commit together; relay after commit plus a 5 second safety net; idempotent fan-out |
| Outgoing webhook delivery | HMAC-SHA256 signing with timestamp and two signatures during rotation, SSRF-safe client, exponential retry (8 attempts over about an hour), circuit breaker, 410 handling, sweeper for lost jobs and interrupted attempts, per-attempt log |
| Integration logs and replay | Event log (accepted, processed, failed, rejected) with duplicate and replay counters; delivery log with attempts; replay of events, deliveries and dead letters, all audited |
| Platform events (plan 11.2) | Catalog of all nine events with samples; delivery proven end to end; `order.confirmed` and `order.cancellation_requested` are produced by the order state machine through the outbox |
| Also in the plan for this module | API usage and rate-limit status, integration health monitor, test and live environment separation, test event sender, dead-letter queue, dashboard pages, developer guide |

New code: modules `websites`, `api-keys`, `outbox`, `dead-letters`, `events`, `orders`, `webhooks`, `integrations`; `apps/webhook-worker`; migration `0002_integration` with 11 tables; contracts for events and the order state machine; security helpers (signing, API keys, URL guard, safe HTTP client); dashboard pages Integrations (five tabs) and Orders and Events (three tabs).

## Verification

| Check | Result |
|---|---|
| `npm test` | 261 tests, all passing, none skipped (with Playwright available; 259 passing and 2 skipped browser tests without it). Phase 1 had 179 |
| `npm run lint` | passes, including the module-boundary, no inline style, no HTML injection and no emoji rules for all new files |
| `npm run typecheck` | 0 errors with `--typeRoots` pointing at a directory that has `@types/node` (this environment has no `node_modules`; run `npm install` first elsewhere) |
| `npm run migrations:check` | passes; drift test covers all 11 new tables across `schema.mjs`, Prisma and SQL, plus row-level security, append-only `order_events`, constraint name length and worker-policy scope |
| `docs/openapi.json` | regenerated, drift-tested |
| Browser run (Chromium, `tests/e2e/integrations.test.mjs`) | Register website, one-time secrets, issue key, add endpoint, send test event, receive signed events, retries and dead letter, deliveries and details, event log with a rejected and a failed event, orders and history, replay and dismiss, light and dark, phone width without sideways scroll; no console errors |
| Screenshots | `docs/phase-2/screenshots/` (20 images) |

Test areas added: signing (tampering, wrong secret, tolerance, rotation, binding to timestamp), API key format and uniqueness, URL guard and private address ranges, the delivery client against a rebinding resolver, order lifecycle code against the Phase 0 spec, event contract and the plan's example event, ingestion (valid, duplicate, conflict, invalid, out of order, stale, unknown order, signed requests and replay window, environments, website isolation, PII masking, replay), key management (once-only, rotation grace, revocation, scope, rate limit, brute-force throttle, cookies are not credentials, cross-site refusal, RBAC, tenant isolation, URL policy), delivery (headers and envelope, subscriptions, backoff timing, dead letter and replay, 410, timeout, connection error, secret rotation, SSRF at connect time, circuit breaker, pause, disable, test sender, atomic outbox, duplicate relay, sweeper recovery, separate worker mode, health), documented snippets run against real signatures (Node and Python executed).

## Run it

```bash
npm run start:api          # terminal 1 (workers run inside it by default)
npm run start:dashboard    # terminal 2, open http://localhost:3000
npm run phase2:receiver    # optional terminal 3: a receiver that verifies webhook signatures
```

In the dashboard: Integrations, Websites and keys, register a website and issue a test key; Webhooks, add `http://127.0.0.1:4000/webhooks/voice-automation` (local development allows http and loopback), copy the secret into `WEBHOOK_SIGNING_SECRET` for the receiver, and press Send test. Then follow `docs/integration-guide.md` to send an order.

## Decisions made in this phase

| # | Decision | Reason |
|---|---|---|
| P2-01 | A website event that is not a valid transition is accepted and recorded with `applied = false`; the platform state does not change and the website's own label is stored as `external_status` | The website owns its own truth; the platform state must never become invalid. Plan 8.1: a callback cannot overwrite arbitrary state |
| P2-02 | `order.cancellation_requested` is allowed from the website and leads to CANCELLATION_REQUESTED only; `order.cancelled` completes it | Plan 11.1 says the cancel endpoint can "cancel or request cancellation"; key decision 7 keeps them separate. The Phase 0 spec and document were extended and the drift tests pass |
| P2-03 | Invalid phone number: the order is accepted and flagged `phoneStatus = invalid` | Dropping an order for a typo loses business data; plan 9 says invalid numbers stop calling and flag, which Phase 3 does |
| P2-04 | Inbound signing is optional per website, with its own secret; the API key is always required | Plan 4.2 says "REST API / signed event"; a bearer key over https is the baseline, signatures add replay protection |
| P2-05 | Strict payload schemas: fields not needed for a call are refused | Plan 11.4: send only what a call needs |
| P2-06 | Money is stored in minor units (`total_minor`) | Avoids floating point |
| P2-07 | Webhook retry: 8 attempts, 30 s base, doubling, cap 6 h; 410 disables the endpoint; 10 failures in a row open a 5 minute safety stop; tests never retry | Plan 4.2 asks for exponential retry and a dead-letter queue, 7.3 for a circuit breaker. All values are settings |
| P2-08 | API usage counters are kept in memory and written in batches (each minute, on read, on shutdown) | Avoids a database write on every request. A crash can lose up to a minute of counters, never an event |
| P2-09 | Webhook and inbound signature scheme lives in `packages/security`; the Phase 0 helper in provider-sdk stays for provider callbacks | Different parties and secrets; avoids coupling the platform scheme to a provider format |
| P2-10 | Version bumped to 0.2.0 | New public API |

## Deviations and limits, stated plainly

1. **The worker app exists but cannot run alone yet.** `apps/webhook-worker` refuses to start on the in-process queue and store, because a second process would see no jobs. It becomes usable when the PostgreSQL and BullMQ adapters exist (open item from Phase 1). Until then the workers run inside the API process, which is tested.
2. **Migration 0002 is not applied to PostgreSQL.** It is checked structurally by the drift test only. The row-level-security policies, the append-only trigger and the `SECURITY DEFINER` key lookup function are unexecuted SQL.
3. **No TLS in the delivery tests.** Receivers in tests are local `http` servers; the https path uses the same client with the same connection guard but was not exercised against a real certificate.
4. **PHP example not executed.** PHP is not installed here. Node and Python examples are executed by tests; the PHP version uses the same algorithm.
5. **Only two of the nine platform events are produced by code today** (`order.confirmed`, `order.cancellation_requested`, through `orders.transition()`), and that method has no screen or HTTP route yet because the voice workflow that calls it is Phase 3. The seven call and workflow events are in the catalog and deliverable (the test sender sends samples), but nothing generates them yet.
6. **Limits kept in memory:** per-key and per-address rate limits and the failed-key throttle are per process. Several API instances need a shared limiter (Redis), as noted in Phase 1.
7. **No retention or deletion policy yet** for events, orders and delivery history, and no customer export or deletion. These need decisions (below) and belong with Phase 3 and 4.
8. **Event payloads are stored as received** (needed for replay) and shown masked. Encryption at rest depends on the database.
9. **No load test.** Delivery concurrency is 5 per process; throughput limits are unmeasured.
10. **The real-network provider test (Phase 0 gate) is still pending.** Phase 3 depends on it.

## Needs your decision (defaults in place)

| Item | Default now |
|---|---|
| How long to keep event payloads, delivery attempts and order history | Kept indefinitely until a policy exists |
| Should creating a live key need an extra step (for example a second admin or an MFA check)? | No extra step; owners and admins already require two-step verification |
| Rate limit for each key | 600 requests per minute, adjustable per key |
| Should the website be allowed to report fulfilment (`order.processing`) before the customer confirmed? | Yes, recorded with the platform state unchanged (P2-01) |

## Open items (need network access or your action)

| Item | Needed from |
|---|---|
| Apply `0001` and `0002` to a scratch PostgreSQL, run `prisma validate`, `prisma migrate diff`, and run the whole suite against the PostgreSQL store | After network access |
| BullMQ driver against Redis, then run `apps/webhook-worker` as its own process with `RUN_WORKERS_IN_API=false` | After network access |
| Build the Docker images (including `webhook-worker.Dockerfile`) and run CI | After network access |
| Send real webhooks to your website's staging endpoint with https and verify with your own code | Project owner and website developer |
| Real-network provider test (Phase 0) and written answers C-01 to C-18 | Project owner |
