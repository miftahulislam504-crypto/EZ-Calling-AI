# Phase 4 decisions

## Owner decisions of 2026-11-30

| Id | Decision | Where it lives | Proof |
|---|---|---|---|
| D-P4-01 | A customer is called at most 4 times a day and 12 times a week | `DEFAULT_CONTACT_POLICY` (dailyCapPerCustomer 4, weeklyCapPerCustomer 12); already the Phase 3 default, now pinned | `tests/integration/owner-decisions.test.mjs` (the fifth attempt in one day is held) |
| D-P4-02 | After a failed transfer the callback is due in 60 minutes | `DEFAULT_ROUTING_POLICY.callbackDelayMinutes`; the Routing tab can change it (5 to 1440 minutes) | `agents.test.mjs`: due exactly 60 minutes after the request, and the event carries the same time |
| D-P4-03 | Calls open with "আসসালামু আলাইকুম" (not "হ্যালো") | `DEFAULT_GREETING`; migration 0004 moves campaigns that still hold the old default | `owner-decisions.test.mjs` |
| D-P4-04 | A customer who opted out is not called, not even to confirm an order | Suppression scope `all` blocks confirmation calls (rule E-03) | `owner-decisions.test.mjs` |
| D-P4-05 | Checkout consent wording: use the defaults | No wording is stored by the platform; the website sends the consent it collected with the order (`customer.consent`) and the basis is recorded (explicit checkout). The exact sentence shown at checkout stays with the website | none needed |

## Decisions taken while building Phase 4 (proposed defaults, change on request)

| Id | Decision | Reason |
|---|---|---|
| P4-01 | Automatic data purging is OFF until the owner turns it on. Proposed periods: event payloads 90 days, personal data on finished orders 365 days, inactive customer profiles 730 days | Redaction cannot be undone and the legal retention periods (compliance question C-13 and following) are not confirmed |
| P4-02 | Purging redacts personal data and keeps the records. A number on the opt-out list is kept after erasure | Reports, billing and the audit log must still add up; the opt-out must keep being honoured |
| P4-03 | Transfer order: available agents (round robin, up to 3), the fallback number, the campaign customer care number, then a callback | Plan 4.8 initial scope; with no agents the Phase 3 behaviour is unchanged |
| P4-04 | An agent state change that the state machine does not allow is refused and recorded, never applied | Same rule as the call state machine (plan 8.1) |
| P4-05 | Agents see the order, the first name and the outcome of a transferred call, never the phone number. The callback list does show the number, and each look is audited | Plan 4.8 "no unnecessary personal data"; a callback cannot be made without the number |
| P4-06 | Live monitor data is read-only; every control calls the service that owns the thing, so rules and audit entries stay in one place | One place per rule |
| P4-07 | The live monitor streams over server-sent events and falls back to polling every 5 seconds | Plan 7.2 "WebSocket/SSE"; SSE needs no extra dependency |
| P4-08 | Alerts show in the dashboard and in metrics. Email, SMS and chat notifications wait for the workflow notify action (Phase 5) | No messaging channel exists yet |
| P4-09 | Low provider balance is evaluated only when the adapter implements the optional `getBalance()`; the sandbox does, a live adapter will from the provider's balance API | The platform cannot know a balance the provider does not report |
| P4-10 | Database or cache outage and AI handoff spikes are named in the rule list as "watched elsewhere" | The application cannot record an incident while its own database is down; the AI agent is Phase 6 |
| P4-11 | The incident timeline combines incident changes with operator actions taken from the audit log | One chronological view without a second table |
| P4-12 | Proposed backup targets: recovery point 1 hour, recovery time 60 minutes, 14 backups kept plus one a week for 8 weeks off the server, drill weekly | The owner has not set targets; these are changeable by the backup schedule and `--keep` |
| P4-13 | Backups are encrypted with `BACKUP_KEY` (AES-256-GCM, signed manifest). Without the key the tool still works but warns, and the drill reports the backup as not encrypted | Plan 15.1 "Backup encryption"; refusing to back up without a key would risk no backup at all |
| P4-14 | A restore never writes into a folder that already holds files, and the drill never starts workers and runs in the test environment | A restore must not overwrite live data, and the drill must not be able to place a call |
| P4-15 | The migration gate refuses renames, new NOT NULL columns without a default and type changes unless `-- allow-breaking: <reason>` is in the file | Plan 18 rollback plan: the previous release must keep working against a migrated database for one deploy |
| P4-16 | Launch acceptance is a file tied to the plan by a test; real-environment items (RN-01 to RN-11) are listed and none is marked done without a pointer to evidence | A launch checklist that can drift from the code gives false comfort |
| P4-17 | Agent notes and disposition codes, skill routing, queues with announcements, warm transfer, softphone and coaching stay in Phase 8 (FT-042) | Plan places the advanced contact center in Phase 8; the media and WebRTC parts need a chosen provider. Say so if you want notes, dispositions and skill routing earlier |

