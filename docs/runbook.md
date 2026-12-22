# Runbook

Plan references: sections 16, 18. Phase 1 covers starting, stopping, health and the first incident checks. Provider, call and queue-recovery procedures are added in Phases 3 and 4.

## Start and stop

```bash
npm run start:api          # API on API_PORT (default 4000)
npm run start:dashboard    # Dashboard on DASHBOARD_PORT (default 3000), proxies /api to API_BASE_URL
```

Stopping with SIGTERM or SIGINT is graceful: the API stops accepting connections, lets in-flight requests finish (up to `SHUTDOWN_GRACE_MS`), drains the queue and flushes the store. Do not use SIGKILL unless it hangs.

## Health

| Check | Meaning | Use for |
|---|---|---|
| `GET /health/live` | The process can answer | Container liveness |
| `GET /health/ready` | Store and queue respond; 503 when a critical dependency is down | Load balancer and deploy gates. Send `Authorization: Bearer $METRICS_TOKEN` for per-component detail |
| `GET /system/status` | Same information for signed-in users (shown in the dashboard header) | Support |

## Metrics

`GET /metrics` needs `Authorization: Bearer $METRICS_TOKEN` (local runs without a token accept loopback only). Key series: `http_requests_total`, `http_request_duration_seconds`, `auth_events_total{event,outcome}`, `authz_denied_total`, `rate_limit_rejections_total`, `queue_jobs{state}`, `queue_oldest_waiting_job_age_seconds`, `audit_events_total`, `app_errors_total`. Example alert rules: `infrastructure/monitoring/alerts.example.yml`.

## Incidents

| Symptom | First checks | Action |
|---|---|---|
| Readiness 503 | Detailed readiness shows which of store or queue is down | Restore the dependency; the API recovers without restart |
| Many 401 on sign-in | `auth_events_total{event="login",outcome="failure"}` and audit `auth.login.failed` (platform audit log, reason field) | Lockout and rate limits already apply; consider tightening `RATE_LIMIT_AUTH_PER_MINUTE` |
| Someone locked out | Lockout lasts `LOGIN_LOCKOUT_MINUTES`; counters are in memory and clear on restart | Wait, or ask a platform administrator to review the account |
| Lost authenticator | Recovery code at sign-in; otherwise a platform administrator disables and re-enables the account after identity verification, then the user re-enrols | Record the identity check outside the system |
| Audit chain reported broken | `GET /businesses/:id/audit-logs/verify` or the platform audit tab shows the first broken sequence number | Treat as a security incident: preserve the database, compare with backups, do not edit rows |
| A webhook endpoint is failing | Integrations overview shows "Failing"; Deliveries tab lists attempts with HTTP status or error; metric `webhook_attempts_total{outcome}` | Fix the receiver, press Send test, then replay failed items from Needs attention. After 10 failures in a row attempts pause for 5 minutes by themselves |
| Deliveries stay Pending | `outbox_pending_events` and `queue_jobs{state="waiting"}` metrics; Integrations health "Event relay" | Check the worker process is running (`/health/ready` on the worker port); the sweeper re-triggers lost jobs within a minute |
| An API key was leaked | Audit log `apikey.created` shows who made it; Usage tab shows its traffic | Rotate with grace 0 (old key stops at once) or revoke; update the website; review events received since the leak |
| A webhook signing secret was leaked | Webhooks tab | Rotate the secret with grace 0 and update the receiver; attackers cannot forge events without it, but old events may have been seen |
| Website sends many rejected events | Orders and Events, Event log, filter Rejected; the record lists each field problem | Tell the website owner which fields to fix; rejected events change nothing |
| Endpoint answers 410 and was disabled | Webhooks tab shows "Disabled, it answered 410 Gone" | Edit the endpoint, enable it, then replay from Needs attention |
| Disk full or store file unreadable (file driver) | `DATA_DIR/store.json` | Restore from backup; the file driver is for development only |

## Secrets

Rotate `APP_SECRET_KEY`: put the old value in `APP_SECRET_KEY_PREVIOUS`, the new value in `APP_SECRET_KEY`, restart. Existing sealed values stay readable; new ones use the new key. Remove the previous key after re-enrolment or re-sealing. Rotate `METRICS_TOKEN` by changing it and the scraper together.

## Not yet available

Nothing from this list is missing any more: backups and the restore drill, incident timeline, status page and rollback are described under "Phase 4: operating the platform" below. What still needs a person or network access is listed in Progress.md.

## Calls (Phase 3)

- **Stop everything now:** Customers and contact policy, Pause all calls (one workspace), or `POST /admin/emergency-stop` as platform admin (all workspaces). Waiting calls are kept and start when resumed.
- **A call does not start:** open it in Calls; "Waiting reason" says which check held it (quiet hours, limit, budget, pause, no provider, provider unavailable).
- **Calls that need a person:** Calls, Needs attention, or Orders and events, Needs attention. Replaying creates a fresh call for the order if it is still waiting for confirmation.
- **A provider is down:** calls wait without using attempts; the circuit breaker shows on the provider account. Nothing is lost.
- **A call looks stuck:** the reconciliation sweep checks calls with no news for 45 minutes. A provider timeout is reconciled automatically; if the provider state cannot be confirmed the call goes to Needs attention.
- **Rotate a provider secret:** Integrations, Voice providers, Rotate secret; update the provider at once, callbacks signed with the old secret are refused.
- **Metrics added:** `call_attempts_total`, `call_attempt_outcomes_total`, `call_checks_total`, `call_state_transitions_total`, `call_transitions_refused_total`, `call_provider_events_total`, `call_customer_responses_total`, `calls_created_total`, `calls_active`, `provider_webhooks_total`, `provider_requests_total`, `provider_circuit_opened_total`, `audio_uploads_total`, `suppression_entries_total`.

## Phase 4: operating the platform

### Something is wrong right now

1. Open Live Monitor. The top of the page says whether calls are paused or the global emergency stop is on.
2. To stop every call of the workspace at once, use Pause all calls (give a reason). Calls in progress finish; waiting calls are held. Resume when it is safe.
3. To stop one thing: pause a campaign, or Disable route on a provider.
4. Wrong data was sent and many calls are waiting: Cancel all waiting calls. It shows how many it will cancel first. It cannot be undone, but a call can be started again from an order.
5. Write down what happened: open an incident (Incidents tab), add notes while you work, resolve it at the end. The timeline also shows the pause, drain and route changes with who did them.

### Reading alerts

Rules run every minute. An incident opens once per problem and closes by itself when the problem is gone. The rule list (Alert rules tab) shows every threshold. Database or Redis outage is watched by the monitoring stack (`infrastructure/monitoring`), not by the application. Notifications by email or chat do not exist yet; someone has to look at the dashboard or the metrics (`ops_incidents_open`).

### A transfer keeps failing

Agents tab, Transfer log: see who was rung and what happened. An agent stuck as Ringing or On a call can be reset by a supervisor; the platform also releases them by itself after a while. If nobody is available, customers get the callback promise and a callback request is created, due in the delay set in Transfer routing (default 60 minutes).

### Data requests

Customer export and erasure are in Customers, on the customer record (owner and admin only). Both are logged without personal data under Settings, Data and privacy. Automatic purging is off until the owner turns it on there.

### Backups and the restore drill

Full steps, targets and the PostgreSQL procedure: `docs/phase-4/restore-drill.md`.

- **Back up:** `BACKUP_KEY=<base64> npm run ops:backup -- create --data ./data --backups ./backups --keep 14`. Run it hourly (cron or a scheduled job). Without `BACKUP_KEY` the backup is not encrypted and the command warns.
- **Check a backup:** `npm run ops:backup -- verify --backups ./backups`. A backup that fails this is useless; fix the cause the same day.
- **Prove it works:** `npm run ops:restore-drill -- --backups ./backups --report docs/phase-4/restore-drill/report.md` once a week and after every change to the storage layout. It restores the newest backup into a scratch folder, starts the application from it without workers, verifies the audit chains and checks references. It never touches live data and cannot place a call. Keep the reports.
- **Restore for real:** stop the API and every worker, restore into a new folder (`npm run ops:backup -- restore --target ./data-restored`), run the drill against it, point `DATA_DIR` at the new folder, start the API, then the workers. The restore command refuses a folder that already holds data.
- **After a restore:** orders the website sent after the backup are missing. The website resends events with the same event ids (idempotent), so replay them from the website. Calls placed after the backup are not in the restored data: check the provider's call list and invoice for that window before resuming calls, and keep the workspace paused until you have.

### Rolling back a release

Decide first: roll back when the new release fails right after a deploy and its migration is additive (the migration gate refuses anything else unless `-- allow-breaking: <reason>` is written in the file). Fix forward when the fault is small and a rollback would itself be risky.

Before every deploy: a verified backup exists (`ops:backup verify`), the previous image tag is written down, `npm run migrations:check` passed, and no migration carries `allow-breaking` without a reviewed plan.

Roll back:

1. Pause calls for every workspace that is affected (Live Monitor, Pause all calls) or use the global emergency stop. Calls in progress finish.
2. Stop the call worker first, then the webhook worker, then the API. This stops new dials and deliveries before the code changes under them.
3. Deploy the previous image tag for the API, then the workers. Do not undo migrations: the migrations are additive on purpose, so the previous release runs against the migrated database. Extra tables and columns are ignored by the old code.
4. Check `/health/ready` on every process and `GET /businesses/:id/audit-logs/verify`.
5. Resume calls. Watch Live Monitor and the incident list for ten minutes; the reconciliation sweep settles calls that were in flight during the switch.
6. Open an incident, write down what was rolled back and why, and resolve it when the fix is shipped.

If a migration was marked `allow-breaking` and the old release cannot run against it, rolling back means restoring the backup taken before the deploy (see "Restore for real"), with the data loss described there. This is why a breaking change must be split into expand and contract releases whenever possible.

Rolling back things that are not code: a voice script goes back through its version list in Voice Studio (published versions are kept); a campaign is paused; a provider route is disabled so the next route takes the call; an environment variable is restored from the deploy record and the process restarted.

## Phase 5: workflows

Everything is on the Workflows screen, in six tabs: Workflows, Runs, Segments, Messages, Tickets and Analytics. Staff notices appear under the bell; copies by SMS or WhatsApp are set in Settings, Notifications.

### A workflow is doing something wrong

1. Open the workflow and press Pause. A paused workflow starts no new runs, and any call it tries to place is blocked with the reason `workflow_not_active`.
2. Open the Runs tab and filter to the workflow. A run that is still waiting can be opened and stopped with Stop this run; if it has a call waiting, that call is cancelled too.
3. To stop everything of that workflow at once, archive it. This cancels all of its open runs. A workflow can be restored later; runs that were cancelled stay cancelled.
4. If it affects the whole workspace, use Pause all calls in Live Monitor (see the Phase 4 section).
5. Fix the workflow in a draft, run the path check, and publish. Runs that already started keep the version they started on. To go back to an older version, open Versions and roll back; that does not touch runs already going.

### A run failed

A failed run puts a warning in the bell of the owner, admins and campaign managers, linked to the run. Open the run: the last step shows which box stopped. The codes you can meet:

| Code | Meaning | What to do |
|---|---|---|
| `step_limit` | The run took more steps than the workflow allows (default 200) | Look for a loop in the draft, usually a retry that points back |
| `wait_too_long` | A wait box asked for more than 90 days | Shorten the wait |
| `effect_error` | A box could not do its job, for example an order update was refused | Read the step detail, fix the data or the box, start the run again by hand |
| `missing_node` | A box points to something that does not exist | The publish checks should prevent this; report it with the run id |

There is no alert rule for workflow failures. Check the Runs tab (filter Failed) and Analytics at least once a day while a new workflow is young.

### A customer was not contacted

1. Open the customer (Customers and Contact Policy). The Timeline shows every call, message, ticket and workflow run, newest first.
2. If a run ended without a call, open the run. A call box that was blocked says why: opt-out, no consent, quiet hours, contact cap, minimum gap or pause.
3. A message that was blocked is in the Messages tab under Recent messages, with the reason. SMS and WhatsApp in the live environment are blocked until a messaging provider is connected; this is not an error.

### Calls are waiting and some matter more

Set Call priority (High, Normal or Low) in Workflow settings, or in a campaign's settings. When more calls are due at once than can go out, high goes first. It never skips quiet hours, caps, the minimum gap or a pause. A steady stream of high calls can keep a low call waiting; if that happens, lower the high one or raise the limit.

### Two people edit one workflow

The second person to save is told "Someone else saved this workflow", and their unsaved changes stay on screen. They reload to see the other person's version and make the change again. Nothing is merged automatically.

### Tickets

Open the Tickets tab. Start moves a ticket to In progress; Resolve asks what was done. Looking at a customer's details from a ticket is recorded in the audit log. Tickets raised by a workflow say so in their source.

### Message templates

A message is sent only from an approved template. Approve a template to use it, and Retire it to stop using it; retiring does not touch messages already sent. Never put card numbers, passwords or one-time codes in a template: the platform does not check for this, and message text is kept in the message log.

## Phase 6: the AI assistant

- **Switch it off at once**: Voice Studio, AI assistant, Switch off (or `POST /businesses/{id}/ai/agent/disable`). Calls that reach an AI conversation step follow "AI not available", which in the template is the normal introduction and keypad menu. Conversations already in progress finish.
- **The assistant hands over too many calls** (alert "AI handoff or error spike", incident subject `live:handoff`): open AI conversations, filter "Handed to a person", read the reasons. Typical causes: a missing approved article (add and approve it), poor speech quality on one network, a threshold set too high (AI assistant, configuration).
- **The language model is failing** (incident subject `live:error`): calls are falling back to the keypad menu, so customers are not harmed. Check the vendor's status and keys. Switch the assistant off if it keeps failing, so each call does not wait for a timeout.
- **Cost is higher than expected**: AI quality, usage. Lower the daily budget, the conversation cost limit or the turn limit. The daily budget stops new conversations (the keypad menu runs instead).
- **A customer complains about something the assistant said**: AI conversations, open it, read the words (permission required, audited), review it with the label that fits, and correct the knowledge article if it was the source. Keep the conversation id.
- **Before changing a live configuration**: it switches the assistant off until the evaluation passes for the new version. Change it in the test environment first.
- **Maintenance**: a job every 10 minutes closes conversations left open and clears words and summaries whose period ended. It is registered when the call worker starts.


## Phase 8 part 2: connectors

Integrations, Connectors. Each connector card shows the last 24 hours; "Problems" counts invalid, failed and rejected requests and stopped deliveries.

- **Requests rejected** (red): the other system signs differently from the connector's authentication, or its secret changed. Compare the header name and format with the Receiving tab. After a secret rotation the old secret works for the chosen grace period only.
- **Requests invalid**: open the request, read the problems, fix the rule, then Replay. A request that already worked is recognised, so replaying is safe.
- **Requests failed with "order not known yet"**: an update arrived before the order, or the connector is not on the same connected system as the store. The sender should retry; if it does not, replay after the order exists.
- **A sender stopped sending**: many senders disable a webhook after repeated failures. Pause answers 503 on purpose; unmatched requests answer 200. Re-enable the webhook in the other system.
- **Deliveries stopped (dead)**: the other system kept failing. Fix it, then Send again on the Deliveries tab. A circuit-open banner means sending waits until the circuit closes; waiting deliveries go out afterwards.
- **Emergency**: pausing a connector stops new sends and makes receiving answer 503. The global emergency stop of Phase 4 does not stop connectors (they place no calls); pause or archive them directly.
- **Privacy requests**: erasing a customer blanks stored request bodies that mention their number. Retention blanks old bodies with the event payload period.

## Phase 8 part 3: insights, experiments and anomalies

Analytics, Insights. Open it first thing in the morning: the Overview lists what needs attention.

- **An anomaly notice arrives** (bell, and the staff email copy if it is switched on): open Anomalies. The row says what is unusual, where (the whole workspace or one provider account), the reading now, the usual reading at this time of day and how many calls it rests on. Network failure or refusal on one account: look at Providers, pause that route if it keeps rising (D8-02 failover still applies), and tell the provider. Cost per call or spend high with normal calls: compare the provider invoice and the rate card on the account. Answer rate low everywhere: check the caller ID and whether it is a public holiday. Press Acknowledge when someone is looking and Close with a note when done. A reading also closes by itself after two clean scans.
- **Too many notices, or none**: Setup, sensitivity. High notices smaller changes. Scanning and notices can be switched off separately. A new workspace raises nothing until it has about two weeks of history.
- **An experiment paused by itself**: the new wording confirmed clearly fewer orders. Read the results, then either Conclude with the current wording kept, or edit the wording in Voice Studio and create a new experiment. Pausing or concluding returns all new calls to the published wording at once.
- **An experiment is ready**: both wordings reached the planned answered calls. Read the difference and its range. Conclude records the decision; the separate Publish button makes the new wording live for everyone.
- **A forecast warning**: the next days may need more lines than the limit, or may pass the daily budget. Raise the account's concurrency limit with the provider and in Providers, move work to another day, or raise the budget in Contact policy. It is an estimate with a band.
- **Return on calling says "not shown"**: the reasons are listed. Usually orders arrive without an amount or in more than one currency; fix the website's event data.
- **Advice looks odd**: check the number of calls it rests on and its confidence label. Advice never changes a setting; ignore it freely.
- **The scan job**: `insights.scan` runs every ten minutes in the ops worker. If anomalies stop appearing, check that the ops worker is up and that Setup has scanning on. "Scan now" runs it for one workspace.

## Phase 8 part 4: marketplace and languages

- **A listing waits in the review queue** (Platform, Marketplace): open Read the wording, read every line in every language, look at what was removed and, for a new version, what changed. Approve, or Reject with a reason the publisher will read. A version with private data cannot be approved.
- **Reports arrive**: Platform, Marketplace, Reports. A listing with reports from three workspaces is hidden until you act. Dismiss, or Act on it (this delists, with a reason). Restore from All listings.
- **Delisting never touches installs.** Workspaces keep their copies. Official listings are changed by a release, not by hand.
- **A template changed in a release**: the start-up seeding adds a new version to its listing; workspaces see "Update available" and install it next to their copy.
- **Turning a regional language on for live calls**: Languages tab, turn it on, give the Prompts tab and `docs/phase-8/language-review.md` to a native speaker, then Record a review with their name. Publishing a prompt in that language withdraws the review; record it again after the speaker has read the change. Until then live calls fall back to Bangla and test calls use the language.
- **A customer in a language that is off** is called in the next language of its chain (Bangla for every regional variety). The panel "Which language would a call use?" shows test and live for any language.
- **SDK problem reports**: ask for the SDK version, the correlation id of the failing call (every error carries it) and the idempotency key.
- **Regenerating the language review sheet** after any wording change: `npm run languages:review-sheet` (a test fails when the sheet and the code differ; the review record is kept).

## Several instances (Phase 8 part 5)

Look first at Platform, Cluster in the dashboard. Failure behaviour is listed in `docs/phase-8/high-availability-and-scale.md`.

**Rolling update**

1. Take a backup and check that the migration gate passed. Apply migrations first; they only add.
2. Replace one API instance at a time. On a stop signal it reports not ready, waits, finishes its requests and leaves the list.
3. Wait until the new one reports on the Cluster screen and `/health/ready` answers 200 before the next.
4. Replace the workers one at a time. A call claimed by a stopped worker returns to the queue when its claim expires.
5. "Mixed versions" on the Cluster screen is normal during the rollout and a problem afterwards.

**Alert SharedStateDegraded (Redis unreachable)**

1. Check Redis and the network. Sign-in and the API keep working, and sign-in lockouts are unaffected; delayed calls and webhooks wait.
2. Request limits are shared out between the instances; a busy client may be refused a little early.
3. After recovery the flag clears within the probe time. Check the failure queue and the queue age.

**Database failover**

1. Press the global emergency stop if calls are running and the standby may be behind.
2. Promote the standby, point `DATABASE_URL` at it, restart the instances one by one.
3. Run reconciliation before lifting the stop, so no call is dialed twice.

This has not been rehearsed: the PostgreSQL store is not built yet.

**Alert RequestsShed**: add an API instance, then look for a slow database or provider. Raising `MAX_IN_FLIGHT` hides the problem rather than solving it.
