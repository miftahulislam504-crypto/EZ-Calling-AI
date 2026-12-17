# Phase 5 decisions

No owner decision was asked for in Phase 5. Everything below is a proposed default taken while building, with the reason. Say so if you want any of it changed.

## Decisions taken while building Phase 5

| Id | Decision | Reason |
|---|---|---|
| P5-01 | A workflow belongs to one environment. Test uses the sandbox. "Promote to live" copies the active test version into a live draft; it is never published or switched on by the copy | Plan 4.5 (publish needs validation and a test) and plan 18 (test and live are separate) |
| P5-02 | Publishing needs three things: no validation error, passing workspace checks, and a path check that passed on exactly this draft (every branch tried, every box reached). Any later change to what the workflow does invalidates the path check; moving or renaming a box does not | A passing check must describe the version that will run |
| P5-03 | A published version never changes. A run keeps the version it started on. Rollback makes an older version the one new runs use; "copy into draft" is a separate action | Plan 4.5 "old executions keep running on the old version" |
| P5-04 | One interpreter runs real runs, the simulator and the path explorer | A passing simulation then describes real behaviour; there is no second copy of the rules to drift |
| P5-05 | Every workflow call must name the business first (`{business_name}` in the opening prompt). Publishing is refused otherwise | Plan 15.2 "identify business and call purpose at call start" |
| P5-06 | Only the customer can confirm, cancel or opt out, so those boxes must come after a keypad box | Plan 22 "separate customer intent from business state" |
| P5-07 | "Update external system" sends `workflow.completed` with `final: false` and the outcome; the end of a run sends `final: true` | The outbound event catalog is fixed by plan 11.2 and was not widened |
| P5-08 | SMS and WhatsApp use approved templates only, and pass through the same consent, opt-out, quiet-hours and pause checks as a call. Only the sandbox adapter exists; live messages are blocked and the log says why | Plan 4.5 and 15.2; no real messaging provider has been chosen |
| P5-09 | Limits: 60 boxes, 200 steps a run, waits up to 90 days, 5 retries, 400 explored paths. A run past the step limit fails with `step_limit` | Keeps a run and the path check bounded |
| P5-10 | The first step of a run is anchored to when the event arrived, not when the worker picked it up | A late worker must not make the 60 minute delay longer |
| P5-11 | A failed run puts a warning notice in the inbox of the owner, admins and campaign managers, linked to the run | Someone must learn that a customer was not contacted; no alert rule exists for workflow failures |
| P5-12 | Staff notices land in the dashboard inbox (the bell). SMS or WhatsApp copies are optional, limited to 5 numbers per channel, only at or above a chosen importance, and skipped in live until a provider exists | Replaces the "alerts show only in the dashboard" limit of P4-08 |
| P5-13 | Customer segments are saved rules. A segment used by a workflow cannot be deleted | A deleted segment would silently change who a workflow reaches |
| P5-14 | A second person saving a stale draft is refused with a clear message; their unsaved changes stay on screen until they reload. Nothing is merged automatically | Silent merging of two edits to a call flow is worse than a refusal |
| P5-15 | Connecting boxes has two paths: dragging from the exit dot, and the Exits list in the right-hand panel. With the keyboard, Enter or Space on an exit dot moves focus to that exit's list, and focus stays there after a choice | Plan 12.4 keyboard accessibility |
| P5-16 | An advanced IVR (language choice, several menu levels, timeout and retry branches, routing to an agent, callback request, an emergency key) is built from the ordinary boxes. There is no separate IVR engine | One mechanism to test; proven by `tests/integration/workflows-ivr.test.mjs` |
| P5-17 | TTS provider and voice selection in Voice Studio, and a cache of generated audio, are not built. Prompt versions, preview, quality checks, the pronunciation dictionary and signed short-lived audio links exist from Phase 3 | Only the sandbox voices exist; both need a real TTS provider chosen in the Phase 0 test (FT-037) |
| P5-18 | Phase 5 code changes after the browser walk-through: the New workflow, "Run for an order or contact", message template and notification settings forms read the wrong property of the select helper and did not work; fixed. Autosave now refreshes the red marks on boxes and the problem notes in the panel; filter lists sit side by side | Found only by opening each screen in a browser |
| P5-19 | Call priority is high, normal or low, set on a workflow (Workflow settings) or on a campaign. When more calls are due at the same moment than can go out, high goes first, then normal, then low; equal priority keeps due-time order. The priority is written into the call when it is created, so a later change affects new calls only | Plan section 9 "campaign priority" |
| P5-20 | Priority is applied before due time, with no aging. A steady stream of high priority calls can keep a low priority call waiting; the minimum gap, quiet hours, contact caps and pauses still apply to every call | Simplest rule that an owner can predict. If waiting low priority calls become a problem, add aging in a later phase |
| P5-21 | A customer's timeline lists the latest 50 of: calls, messages, tickets and workflow runs. It carries status codes and titles only, never message text or a full phone number | Plan 2.2 and 4.4; data minimisation (plan 15.2) |
