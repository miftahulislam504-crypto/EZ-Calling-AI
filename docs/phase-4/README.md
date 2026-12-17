# Phase 4: agent and operations

Version 0.4.0. Built on the Phase 3 project. Nothing in Phases 0 to 3 was rewritten; Phase 4 adds modules and hooks into the calls module at five places.

## What was built

| Area | What it does | Code |
|---|---|---|
| Agent directory | Profile, phone (E.164, unique per workspace), working schedule, accepts-transfers switch, optional link to a team member, archive and restore | `apps/api/src/modules/agents` |
| Agent state machine | OFFLINE, AVAILABLE, RINGING, BUSY, WRAP_UP with one transition table; refused moves are recorded; append-only history | `packages/contracts/src/operations.mjs`, `agents.presence.mjs` |
| Transfer routing | Round robin or least busy; hunts through up to N agents, then the fallback number, then the campaign number, then a callback; wrap-up time; stuck states are released by a sweep | `agents.routing.mjs` |
| Transfer outcome log | One row for every target tried: who, how long it rang, result | table `agent_transfers`, Agents page |
| Agent console | Availability, calls transferred to me with order context (no phone number), callbacks with the number to call (audited), complete with a note | `/agents/me/...` |
| Live monitor | Calls in progress, queue, providers, agents, spend; server-sent events with polling fallback; masked numbers; no recordings or transcripts | `apps/api/src/modules/monitor` |
| Operational controls | Pause or resume the workspace, pause a campaign, disable a provider route, drain the queue (preview first), reset an agent | monitor controls |
| Failure queue | Calls to review, long-held calls, blocked calls, overdue callbacks, dead letters; replay, mark reviewed, start now, cancel, dismiss, replay all | monitor failures |
| Alerts and incidents | 10 rules checked every minute, one incident per problem, auto resolve, manual incidents, notes, timeline | `apps/api/src/modules/alerts` |
| Cost dashboard | Budget, cost per call, per answered call, per confirmed order, per minute; by provider, campaign, day and hour; top calls | `usage/costs.service.mjs` |
| Operations analytics | By hour and weekday, attempt number, campaign, time to decision, agent transfers | `usage/operations.report.mjs` |
| Overview | Received, answered, minutes, cost, workflow success, provider health, agents, incidents | `/monitor/overview` |
| Data and privacy | Retention policy with preview, purge, per-customer export and erasure, request log | `apps/api/src/modules/retention` |
| Status page | `/status.html`, platform health only | `apps/dashboard/public/status.html` |

## Hooks into Phase 3 code

1. `calls.processor`: key 2 asks `agents.nextTarget` and reserves the agent; `transfer.failed` tries the next target; `transfer.connected` and `call.ended` update the agent; the callback delay comes from the routing policy.
2. `calls.workflow`: `resolveReview`, `drainWaiting`, a note on callback completion.
3. `calls.service`: `liveView`, `failureView`, and the scheduler tick also runs the agent sweep.
4. `sandbox` adapter: test controls `refuseTransferTo` and `setBalance`, and the optional `getBalance()`.
5. `pipeline`: a route can return `{ stream }` for server-sent events.

## Fixes found on the way

- `GET /calls?needsReview=true` returned 422 because a boolean query value arrives as text. Added `v.flag()` and used it.
- The Phase 3 browser test depended on the time of day (quiet hours hold the test call at night). It now moves quiet hours away from the current time.
- The three Phase 0 example files `docs/phase-0/data/*.json` were missing from the Phase 3 zip and are restored.
- The Phase 1 browser test looked for a Live Monitor placeholder; it now checks Workflows.

## Added in the second round of Phase 4

| Area | What it does | Where |
|---|---|---|
| Backups | Encrypted copy of the file store and audio, signed manifest, verify, restore into an empty folder, prune | `infrastructure/scripts/phase4/backup.mjs`, `backup-lib.mjs` |
| Restore drill | Seven checks on a restored copy, report with times; never touches live data, never starts workers | `infrastructure/scripts/phase4/restore-drill.mjs`, `docs/phase-4/restore-drill/` |
| Rollback | Runbook steps and a migration gate rule that refuses changes the previous release cannot live with | `docs/runbook.md`, `scripts/check-migrations.mjs` |
| Load and resilience | Eight scenarios with assertions, a runner and a report | `tests/load`, `docs/phase-4/load-report.md` |
| Launch acceptance | The eleven criteria of plan 17.4 tied to named tests, plus the real-environment checklist | `docs/phase-4/launch-acceptance.md` |

## Not done (honest list)

- Everything in `launch-acceptance.md` under "Needs the real environment": real calls, PostgreSQL (migrations 0001 to 0004, row-level security, the restore drill on it), Redis, S3, separate worker processes, legal answers, Bangla review, support ownership.
- Agent notes and disposition codes, skill routing, queues with wait-time announcements, warm transfer, softphone, coaching (plan 4.8 advanced, FT-042, Phase 8; decision P4-17).
- Notifications by email, SMS or chat (Phase 5).

## How to run

```
npm test            # 450 tests including the Phase 4 browser test; set PLAYWRIGHT_PATH for the browser tests
npm run lint
npm run openapi
npm run migrations:check
```
