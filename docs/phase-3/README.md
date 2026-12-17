# Phase 3: Reliable Voice MVP

Exit criterion from the plan: order confirmation works end to end on real mobile networks.

**Status: deliverables built and tested against the sandbox provider; exit gate OPEN.** The whole confirmation flow works end to end: an order event creates a call 60 minutes later, the call is placed, the customer presses 1, 2 or 3, the order and the website are updated, retries and quiet hours apply, and every step is recorded. It has **not** been run on a real mobile network, because the provider is chosen by the Phase 0 real-network test, which needs your action. No live telephony adapter exists yet.

## What was built

| Plan item (section 20, Phase 3) | Result |
|---|---|
| Provider adapter | Adapter contract (`createOutboundCall`, `endCall`, `transferCall`, `getCallStatus`, `verifyWebhook`, `normalizeWebhook`, plus `renderControl`), capability registry, contract tests that every adapter must pass, provider accounts per workspace and environment with sealed secrets, circuit breaker, rate and concurrency limits. A **sandbox adapter** simulates a telephone network with ten scenarios and never places a real call |
| Delayed call scheduler | The order event creates a waiting call (default 60 minutes after the order was placed); a scheduler finds due calls; the schedule lives in the database, not in the queue |
| Call worker | A worker claims a call (the claim is the lock), runs the pre-call checks, pins the prompts, records the attempt, then asks the provider. `apps/call-worker` runs it as its own process |
| Voice script and audio | Voice Studio: 13 prompts with the Bangla wording from the prompt pack, versions with draft and publish, variables, recordings with quality checks, signed short-lived links, pronunciation dictionary, static fallback message, spoken Bangla numbers |
| DTMF capture | Provider callbacks carry keys; the platform answers each with instructions (speak, play, collect a key, transfer, hang up) |
| Confirm, agent and cancellation branches | Key 1 confirms the order; key 2 transfers to customer care, or leaves a callback request when nobody answers; key 3 records a cancellation request (the order is not cancelled). Invalid key and no key repeat the menu once |
| Call state machine | 13 states, one transition table, 42 transitions, tested; provider callbacks cannot write a state |
| Retry and quiet-hour engine | Three attempts 30 minutes apart (busy 15), by failure reason; quiet hours 23:00 to 07:00 in the business time zone, working hours, holidays, customer preferred window, daily and weekly limits, minimum gap, daily budget, concurrency |
| Provider webhook processor | Signed, replay-protected, de-duplicated callbacks; late, repeated and out-of-order callbacks are recorded and ignored; unknown timeouts are reconciled with the provider and never retried blindly |
| Call attempt history | Append-only history of every state change, callback, check and ignored callback; attempts with outcome, customer response, length and cost |
| Also in the Foundation Release | Customers with consent and opt-out, contact policy, campaigns (draft until activated), callback requests, usage ledger, basic reports, call events to the website (all nine), failure queue integration, dashboard pages |

New code: modules `customers`, `contact-policy`, `voice-studio`, `providers`, `campaigns`, `usage`, `calls`; packages `storage` and the adapter part of `provider-sdk`; `apps/call-worker`; migration `0003_voice` with 16 tables; contracts for the call lifecycle and the voice prompts; dashboard pages Calls, Campaigns, Voice Studio, Customers and contact policy, Analytics, Usage and billing, and a Voice providers tab in Integrations.

## Verification

| Check | Result |
|---|---|
| `npm test` | 387 tests, all passing, none skipped (with Playwright available). Phase 2 had 261 |
| `npm run lint` | passes, including the module-boundary, no inline style, no HTML injection and no emoji rules for all new files |
| `npm run typecheck` | 0 errors (run with `--typeRoots` pointing at a directory that has `@types/node`) |
| `npm run migrations:check` | passes; drift test covers the 16 new tables across `schema.mjs`, Prisma and SQL, row-level security, append-only `call_events` and `usage_records` |
| `docs/openapi.json` | regenerated, 119 operations, drift-tested |
| Browser run (Chromium, `tests/e2e/voice.test.mjs`) | Add a provider, activate a campaign, place a test call, follow it in Calls, publish a prompt, upload a recording, add a pronunciation, open a customer, opt a number out, change and pause the contact policy, read analytics and usage; phone width and dark mode; no emoji; no console errors |
| Screenshots | `docs/phase-3/screenshots/` (16 images) |

Test areas added: call state machine, time zones and quiet hours (including a daylight saving zone), Bangla number words, retry policy, IVR, audio analysis, prompt rendering, object storage, **provider adapter contract**; confirmation flow for keys 1, 2, 3 and every failure; retry timing; quiet hours; pause and emergency stop; consent and opt-out; limits and budget; prompt pinning; **callback signatures, duplicates, out-of-order and stale callbacks; provider timeout reconciliation; provider outage; circuit breaker; rejected calls; stuck calls; cancelling a ringing call**; **crash recovery and two workers racing for one call**; Voice Studio including signed link expiry; roles and permissions for every new route; **tenant isolation of every new table**; append-only history; reports and usage.

## Run it

```bash
npm run start:api          # workers run inside it by default
npm run start:dashboard    # open http://localhost:3000
```

1. Integrations, Voice providers: add a **sandbox** account.
2. Campaigns, test campaign: set the customer care number, then Activate. Place a test call and pick what the simulated customer does.
3. Send an order through the test API key (Integrations, Developer guide). With the default 60 minute delay the call comes an hour later; set "Start after" to 0 in the campaign to see it at once, or open the call in Calls and press Call now.
4. In the test environment the last digit of the phone number decides what the sandbox does: 1 confirm, 2 customer care connects, 3 cancellation request, 4 no answer, 5 busy, 6 invalid key, 7 no key, 8 hang-up, 9 network failure, 0 nobody takes the transfer.

For separate processes (needs the shared database and queue, see open items): `RUN_WORKERS_IN_API=false`, then `npm run start:webhook-worker` and `npm run start:call-worker`.

## Decisions made in this phase

| # | Decision | Reason |
|---|---|---|
| P3-01 | The test environment only ever uses the sandbox; the live environment never does. Enforced when an account is created | A test order must never dial a real phone |
| P3-02 | Campaigns start as drafts; activation needs an active provider account for the environment | Nothing is dialed by accident |
| P3-03 | Order confirmation is not an "essential" call by default. Any opt-out blocks it; a full Do Not Call entry always does. A campaign can be marked essential after legal review | The plan blocks non-essential calls after an opt-out; the conservative reading is to call nobody who opted out |
| P3-04 | Consent: if the order carries no consent data, placing the order is recorded as the basis (`order_relationship`). If the website sends `customer.consent.transactional = false`, the call is blocked. A policy switch requires explicit consent instead | Plan 4.4 wants source, purpose and time on every record. OD-08 (checkout wording) is still open |
| P3-05 | Provider outcome and customer response are separate fields; "answered, no key pressed" is retried like a missed call and ends as `no_response`, not `unreached` | Plan 8.2 |
| P3-06 | Retries exhausted: the order stays waiting for confirmation (owner decision OD-03); the call ends as `unreached` | OD-03 |
| P3-07 | A request that times out is never repeated. The attempt is marked unknown and reconciled with the provider; only after repeated "no such call" answers is it released and tried again. Late callbacks of a released attempt are answered with hang-up | Plan 6.3 |
| P3-08 | Provider unavailable does not use an attempt; the call waits 2 minutes and tries again; repeated failures open a circuit breaker | Plan 9 "Provider outage: queue until provider recovers" |
| P3-09 | A call that is answered, then the provider's call ends with no decision, is retried. A call being transferred when the customer hangs up goes to the callback route | Plan 17.2 |
| P3-10 | Prompts with order details are always spoken by text-to-speech; only prompts without personal data can be recordings, served through links that expire in 10 minutes | Plan 4.6: no personal data in public audio |
| P3-11 | The prompt versions and order details are pinned when each attempt is queued and kept in the call | Rule R-06 |
| P3-12 | The workflow starts inside the same transaction that stores the order event | An order is never left without its call, and a failure rolls the event back so the website retries |
| P3-13 | If a dynamic prompt cannot be produced, the static fallback message (P11) plays, the call ends as `fallback_played` and goes to the failure queue; it is not retried | P11 exists for this; retrying would repeat the fault |
| P3-14 | Pause, emergency stop, budget, holidays and customer preferred time were built now because the pre-call checks E-06 to E-10 need them | The checks run before every attempt |
| P3-15 | Order spoken as digits ("এক, শূন্য, শূন্য, শূন্য, এক"), long references shortened to the last six digits; amounts spoken as Bangla words with the currency word. The order summary prompt no longer has a fixed "টাকা" after the amount, because the amount carries its currency word | Prompt pack S1 to S4 |
| P3-16 | Version bumped to 0.3.0 | New public API |

## Deviations and limits, stated plainly

1. **No real call has been placed.** Everything above is proven against the sandbox simulator, which follows the same signed-callback contract a real provider must. Real caller ID, Bangla audio over the network, keypad reliability, transfer and billing behaviour are unknown until the Phase 0 test is run.
2. **No live adapter.** The registry has one entry (sandbox). Adding the chosen provider means one file that implements the adapter contract and passes `tests/contract/provider-adapter-contract.test.mjs`. A live provider account cannot be created until then, and the live campaign cannot be activated.
3. **Migration 0003 is not applied to PostgreSQL**, and `prisma validate` was not run (no network). Only the structural drift test covers it. The partial unique index "one active confirmation call per order" exists in SQL and is enforced by code in the in-memory store; the real database has not enforced it yet.
4. **S3 storage is refused** (needs a client library and network). Production configuration therefore refuses to start until S3 exists, unless `ALLOW_NON_DURABLE_STORE=true`. Local disk works on one host. A separate call worker never reads audio (the API serves it), so it does not need the same disk.
5. **A separate call worker needs the shared database and queue**, which do not exist yet; it refuses to start on the in-process ones, like the webhook worker.
6. **Text-to-speech quality and wording are unreviewed.** The Bangla prompts are the prompt pack wording; the dashboard says so until a version is published. The number words and the extra prompts (P01B and the test notice text) were written for this phase and need the same native speaker review.
7. **The scheduler and executor run in one process.** The plan lists a separate scheduler worker; they can be split with a role filter later.
8. **Costs are estimates** from the rates typed on the provider account; invoices are not reconciled (Phase 7).
9. **No retention, export or deletion** for calls, consent and recordings yet (Phase 4). Recordings and call history are kept indefinitely.
10. **Rate limits and the provider circuit breaker counters are per process** and, like the daily budget, assume one scheduler. Several API instances need Redis.
11. **No load test** of call volume or the scheduler under many waiting calls.
12. **A call in progress is not hung up when the website cancels the order.** Calls that are waiting, claimed or ringing are cancelled; a customer already talking finishes, and the later key is ignored if the order is no longer waiting.

## Needs your decision (defaults in place)

| Item | Default now |
|---|---|
| Contact limits per customer | 4 calls a day, 12 a week, at least 15 minutes between calls |
| Callback request due time after a failed transfer | 60 minutes |
| Greeting word at the start of the call (OD-10) | "হ্যালো", changeable per campaign |
| Should a business be allowed to mark order confirmation essential (so a normal opt-out does not stop it)? | Allowed per campaign, off by default |
| Calls at the same time per workspace and per provider account | 5 and 5 |
| Checkout consent wording and whether the website should send it (OD-08) | Optional field `customer.consent`; without it the order is the basis |

## Open items (need network access or your action)

| Item | Needed from |
|---|---|
| Real-network provider test (Phase 0) and the live adapter | Project owner, then the next step is one adapter file |
| Native Bangla speaker review of prompts and number words | Project owner |
| Written compliance answers C-01 to C-18, including quiet hours and caller ID | Project owner and legal advisor |
| Apply `0001` to `0003` to a scratch PostgreSQL, run `prisma validate`, and run the suite against it | After network access |
| BullMQ against Redis, then run both workers as their own processes | After network access |
| S3 driver | After network access |
| Docker images and CI | After network access |
