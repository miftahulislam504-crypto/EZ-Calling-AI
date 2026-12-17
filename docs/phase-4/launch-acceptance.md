# Launch acceptance (plan section 17.4)

Plan references: 17.4 (launch acceptance), FT-081. Each criterion of the plan has one row below. A row names the tests that prove it, where it has been proven, and what is still missing. `tests/contract/launch-acceptance.test.mjs` checks that every plan criterion is here and that every named test still exists, so this file cannot drift from the code.

How to read the status:

- **Automated, sandbox**: proven by tests that run against the simulated provider, the in-memory store and a simulated clock. Run `npm test`.
- **Open**: something that cannot be proven in the build environment is still missing; it is listed under "Needs the real environment" below.
- **Owner action**: only a person can finish it.

**Result today: NOT READY to call real customers.** All criteria are proven on the sandbox. None is proven on a real network, and two (backup restore, support process) have an open part.

| Id | Plan criterion | Evidence (test file :: test title) | Status | Still missing |
|---|---|---|---|---|
| LA-01 | No duplicate call for duplicate event | tests/integration/calls-rules.test.mjs :: a duplicate event creates no second call ; tests/integration/event-ingestion.test.mjs :: the same event sent twice is a duplicate ; tests/integration/calls-recovery.test.mjs :: two workers racing for the same job place one call ; tests/load/resilience.test.mjs :: queue burst: every order gets exactly one call | Automated, sandbox | Repeat on a real provider with a real timeout (RN-01) |
| LA-02 | No call after confirmed/cancelled/opted-out state | tests/integration/calls-rules.test.mjs :: the website cancelling the order before the call stops the call ; tests/integration/calls-rules.test.mjs :: the order changing state while a retry waits cancels the retry ; tests/integration/calls-rules.test.mjs :: an opt-out stops a waiting call at once ; tests/integration/owner-decisions.test.mjs :: D-P4-04 a customer who opted out is not called ; tests/integration/calls-confirmation.test.mjs :: key 1: the order is confirmed | Automated, sandbox | Legal confirmation that order confirmation is not an "essential" call exempt from opt-out (C-13, decision P3-03) |
| LA-03 | Correct business timezone and quiet hours | tests/unit/time-zone.test.mjs :: local time follows the business time zone, not the server ; tests/unit/time-zone.test.mjs :: quiet hours cross midnight and end at the configured local time ; tests/integration/calls-rules.test.mjs :: quiet hours: a call due at night waits until 07:00 business time ; tests/integration/calls-rules.test.mjs :: a daily budget stops further calls until the next local day | Automated, sandbox | Legal confirmation of 23:00 to 07:00 as the quiet window (C-13) |
| LA-04 | Correct DTMF outcome | tests/unit/ivr.test.mjs :: key 1 confirms, key 2 transfers, key 3 asks for cancellation ; tests/unit/ivr.test.mjs :: only the first digit counts and digits other than 1, 2 and 3 are invalid ; tests/integration/calls-confirmation.test.mjs :: key 2: the call is transferred to customer care ; tests/integration/calls-confirmation.test.mjs :: key 3 records a cancellation request | Automated, sandbox | Keypad capture on a real mobile network (RN-02) |
| LA-05 | Correct external order sync | tests/integration/calls-confirmation.test.mjs :: key 1: the order is confirmed, the call completes and the website is told ; tests/integration/event-ingestion.test.mjs :: website events move the order only through valid transitions ; tests/integration/webhook-delivery.test.mjs :: an event is delivered signed ; tests/load/resilience.test.mjs :: webhook endpoint down | Automated, sandbox | A real https webhook to the staging website, verified with the website's own receiver code (RN-06) |
| LA-06 | Provider status reconciled | tests/integration/calls-provider-reliability.test.mjs :: a provider timeout is reconciled, not retried ; tests/integration/calls-provider-reliability.test.mjs :: a call that goes silent is closed by reconciliation ; tests/integration/calls-recovery.test.mjs :: a worker that died while dialing ; tests/load/resilience.test.mjs :: provider outage | Automated, sandbox | The real provider's status API and callback behaviour (RN-01, RN-03) |
| LA-07 | Tenant isolation passes | tests/integration/tenant-isolation.test.mjs :: a member of one workspace cannot read, change or list another workspace ; tests/integration/operations-security.test.mjs :: a second workspace sees none of the first workspace ; tests/integration/operations-security.test.mjs :: every Phase 4 route enforces its permission for every role | Automated, sandbox | Row-level security checked on PostgreSQL (RN-04): today isolation is proven in application code only |
| LA-08 | Spending and concurrency limits work | tests/integration/calls-rules.test.mjs :: a daily budget stops further calls until the next local day ; tests/integration/calls-rules.test.mjs :: the contact policy engine reports which rule held a call ; tests/integration/alerts.test.mjs :: the daily budget warns at the share you set ; tests/load/resilience.test.mjs :: concurrency cap ; tests/load/resilience.test.mjs :: provider rate limit ; tests/load/resilience.test.mjs :: cost spike | Automated, sandbox | The provider's real limits and billing increments (RN-01). Note: the budget is a soft limit, see docs/phase-4/load-report.md |
| LA-09 | Audit logs available | tests/integration/audit.test.mjs :: the audit chain verifies, and any edit, deletion or reordering is detected ; tests/integration/audit.test.mjs :: a failed action leaves no audit entry and no data change ; tests/integration/operations-security.test.mjs :: append-only history tables reject edits and deletes | Automated, sandbox | Append-only enforced by the PostgreSQL trigger (RN-04) |
| LA-10 | Backup restore verified | tests/integration/restore-drill.test.mjs :: a backup restores into a working copy ; tests/integration/restore-drill.test.mjs :: data that was already tampered with before the backup is caught ; tests/integration/restore-drill.test.mjs :: the backup is encrypted | Automated, sandbox (file store) | The same drill on PostgreSQL (RN-05), and a copy of `BACKUP_KEY` kept off the server (owner) |
| LA-11 | Support and incident process ready | tests/integration/alerts.test.mjs :: an incident can be opened by hand, acknowledged, noted, resolved and reopened ; tests/integration/alerts.test.mjs :: a provider outage opens one incident ; tests/integration/monitor.test.mjs :: pausing the workspace holds every call, resuming lets them go | Owner action | Name who watches the dashboard and who is called at night, and how a customer reaches support. No email or chat alert exists yet (Phase 5), so someone has to look (RN-07) |

## Needs the real environment

These cannot be done in the build environment. The platform is not ready to call real customers until each is checked off by a person.

| Id | What | Who | Done |
|---|---|---|---|
| RN-01 | Real-network test with the chosen provider: Bangla audio, keypad 1, 2 and 3, transfer, no answer, busy, caller ID, status callbacks, timeouts (Phase 0 plan, groups A to K), then the provider's adapter passes the adapter contract tests | Owner | No |
| RN-02 | Keypad capture and audio clarity heard on at least two mobile networks in Bangladesh | Owner | No |
| RN-03 | Provider callback signature, replay window and call status API verified against the live provider | Owner and developer | No |
| RN-04 | Migrations 0001 to 0004 applied to PostgreSQL; `prisma validate`; the whole suite run against it; row-level security and append-only triggers checked | Developer (needs network) | No |
| RN-05 | Restore drill on PostgreSQL following `docs/phase-4/restore-drill.md`, report kept | Developer (needs network) | No |
| RN-06 | Real https webhook to the staging website, verified with the website's receiver code | Website developer | No |
| RN-07 | Support and incident ownership written down (who watches, who is called, escalation, customer support contact) | Owner | No |
| RN-08 | Compliance answers C-01 to C-18 in writing, including quiet hours and whether order confirmation may ignore an opt-out | Owner and legal adviser | No |
| RN-09 | Native Bangla speaker has reviewed the prompt pack and the spoken number words | Owner | No |
| RN-10 | Redis queue, S3 audio storage and separate worker processes run and tested; load run repeated on the staging stack | Developer (needs network) | No |
| RN-11 | `BACKUP_KEY` and `APP_SECRET_KEY` stored in a secret manager and on paper, apart from the backups | Owner | No |

## Rule for go and no-go

Launch only when every row above is Automated and passing, every RN item is Done, and the latest restore drill report is less than a week old.
