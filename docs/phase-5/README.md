# Phase 5: advanced workflow platform

Plan section 20, Phase 5. Exit criterion: new use cases can be configured without writing custom business logic for each campaign.

## What was built

- `packages/workflow-engine`: pure code, no I/O. One interpreter runs real runs, the simulator and the path explorer, so a passing check describes real behaviour.
- `apps/api/src/modules/workflows`: definitions, versions, runtime, analytics. Also new modules `messaging`, `notifications`, `tickets`.
- `apps/workflow-worker`: moves runs on a timer (`npm run start:workflow-worker`).
- Migration `0005_workflows`: 11 tables, two widened check constraints.
- Dashboard: Workflows (list, runs, segments, messages, tickets, analytics), the visual builder, run detail, the notification bell, Settings, Notifications.

## How it fits the existing system

- A workflow call is an ordinary call (purpose `workflow_call`) in the existing state machine, usage ledger and transfer routing. Each workflow owns a hidden campaign (kind `workflow`) for provider choice, pause and call analytics.
- The built-in order confirmation campaign is unchanged. It and a workflow that confirms orders cannot both be active in one environment.
- Call events of a workflow call go to the engine through `calls.flow.mjs`; the engine never talks to a provider.

## Decisions

1. Workflows belong to one environment. Test uses the sandbox. Promote copies the active test version to live as a draft.
2. Publishing needs: no validation errors, and a path check that passed on exactly this draft (every branch tried, every box reached). A published version never changes. Runs keep the version they started on.
3. Every call must name the business first (`{business_name}` in the opening prompt). Publishing is refused otherwise.
4. Only the customer can confirm, cancel or opt out, so those boxes must come after a keypad box.
5. The outbound webhook catalog is pinned by plan 11.2, so "update external system" sends `workflow.completed` with `final: false` and the outcome; the end of a run sends `final: true`.
6. SMS and WhatsApp: approved templates only, through the same consent, opt-out, quiet-hours and pause checks as a call. Only the sandbox adapter exists. Live messages are blocked and say why.
7. Limits: 60 boxes, 200 steps per run, waits up to 90 days, 5 retries, 400 explored paths.
8. The first step of a run is anchored to when the event arrived, not to when the worker got to it.
9. `apps/api/src/common/platform.mjs` re-exports the engine, as the lint rule requires.
10. The drift test now ignores `DROP CONSTRAINT` names, because widening a check drops the old one.

## Added when Phase 5 was finished

- Browser test `tests/e2e/workflows.test.mjs` opens every Phase 5 screen against a real API: the New workflow dialog and all ten templates, the builder (checks, simulate, versions), a keyboard-only connection, two people editing one draft, runs, segments, messages, tickets, analytics, the bell, notification settings, the customer timeline, call priority on a workflow and a campaign, phone width and an emoji scan. Screenshots are in `docs/phase-5/screenshots`.
- Defects the browser test found and fixed: the New workflow, "Run for an order or contact", message template and notification settings forms read the wrong property of the select helper and did not work; after an autosave the builder kept the old red marks and problem notes; filter lists stacked at full width; step timelines drew two markers.
- Keyboard path for connecting boxes: Tab to an exit dot, Enter, and focus lands on that exit's list in the panel; focus stays there after a choice.
- Customer interaction timeline (calls, messages, tickets, workflow runs) in the customer dialog.
- Call priority (high, normal, low) on a workflow or a campaign. Decisions P5-19 and P5-20.
- Advanced IVR proof, `workflows-ivr.test.mjs`: language choice, two menu levels, timeout and retry branches, agent routing, callback request and an emergency key.
- Typecheck is clean again (22 typing-only fixes in the engine and the API). In this environment it needs `tsc -p tsconfig.json --typeRoots /opt/npm-tools/node_modules/@types` because `@types/node` is not installed.
- `docs/phase-5/decisions.md`, the Phase 5 rows and notes of `docs/feature-traceability.md`, and the Phase 5 section of `docs/runbook.md`.

## What is not done

- No real call or real SMS has been sent. Everything ran against the sandbox, as in earlier phases.
- The AI conversation box is a placeholder until Phase 6. The inbound webhook trigger is listed as unavailable.
- TTS provider and voice selection, and a cache of generated audio (FT-037), need a real TTS provider from the Phase 0 test.
- Priority has no aging: a steady stream of high priority calls can keep a low priority call waiting (P5-20).
- Message templates are not scanned for card numbers, passwords or one-time codes; the runbook says not to put them there.
- There is no alert rule for workflow failures; a failed run puts a warning in the bell of the owner, admins and campaign managers.
- Known flaky test: `retention.test.mjs` failed once under full-suite load in the Phase 4 baseline and passes alone.
