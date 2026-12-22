# Database Design

Plan references: section 10, 10.1. Source of truth for the foundation tables is `apps/api/src/storage/schema.mjs`. `prisma/schema.prisma` and `prisma/migrations/0001_foundation/migration.sql` must match it; `tests/contract/database-drift.test.mjs` fails when they do not.

## Tables in Phase 1

| Table | Purpose | Tenant scoped |
|---|---|---|
| users | Accounts: email, password hash, platform role, status, forced-change flag | No (global identity) |
| businesses | Workspaces: name, slug, timezone, locale, status | Is the tenant |
| business_members | Role of a user inside a workspace; unique per business and user | Yes |
| sessions | Server-side sessions: token hash, device label, idle and absolute expiry, active workspace | No |
| user_mfa | Sealed TOTP secret, replay counter, hashed recovery codes | No |
| mfa_challenges | Short-lived, single-use, attempt-limited sign-in challenges | No |
| audit_logs | Append-only hash chain, one chain per workspace plus the platform chain | Yes (nullable for platform) |

## Tables in Phase 2 (`0002_integration`)

All are tenant owned (`business_id`, tenant-scoped unique constraints, row-level security enabled and forced).

| Table | Purpose |
|---|---|
| websites | Registered website or app; sealed request signing secret, signed-request switch |
| api_keys | Key prefix (lookup) and SHA-256 hash only; environment, scopes, rate limit, expiry, revocation, rotation link |
| webhook_endpoints | Destination URL, event subscription, sealed signing secret (current and previous during rotation), health counters, circuit breaker state |
| outbox_events | Transactional outbox: the event envelope written with the domain change, relayed to subscribers |
| webhook_deliveries | One row per event and endpoint (and per replay): status, attempt count, next attempt time, last result |
| webhook_attempts | Every attempt: outcome, status code, duration, a short response excerpt |
| external_events | Every inbound request, including rejected ones; payload, hash for idempotency, status, duplicate counter, replay counter |
| orders | Order mirror per website and environment; platform lifecycle `status` and the website's `external_status`; phone stored in E.164 |
| order_events | Append-only order history with whether each change was applied and why not |
| dead_letter_events | Items that failed processing or delivery, with replay or dismissal |
| api_usage_hourly | Requests per key and hour (accepted, rejected, rate limited, errors) |

Worker access: PostgreSQL policies accept `app.worker = 'on'` only on the tables background workers need (outbox, deliveries, attempts, endpoints, dead letters, usage, events, orders). API key authentication happens before the tenant is known, so it uses the `SECURITY DEFINER` function `vap_find_api_key()`, which returns only authentication columns. Money is stored as `total_minor` (poisha) to avoid floating point. The migration is written for PostgreSQL and checked by the drift test, but not applied to a server (same status as 0001).

Later phases add calls, customers and usage (Phase 3), workflows (Phase 5) and billing (Phase 7).

## Rules applied (plan section 10.1)

- Tenant-owned rows have `business_id`; the store rejects inserts without it and rejects changes to it.
- Uniqueness is tenant scoped (`business_id, user_id`). Platform-wide uniqueness only for identity (`email_normalized`, `slug`).
- Timestamps are UTC (`timestamptz`); the business timezone is applied only for display.
- Secrets are never stored in plain text: passwords are scrypt hashes, session and challenge tokens are SHA-256 hashes, recovery codes are SHA-256 hashes, TOTP secrets are AES-256-GCM sealed with a purpose-bound key and a row-bound context.
- Phone numbers are normalized to E.164 by `packages/validation` (customer tables arrive in Phase 3).
- PII access is logged through `audit.recordPiiAccess` (applied to customer data from Phase 3).
- Migrations are version controlled and checked by `npm run migrations:check` (contiguous numbering, lock file, destructive statements need an explicit reason).

## Audit chain

Each entry stores `prev_hash` and `hash = SHA-256(prev_hash, chain, seq, actor, action, target, outcome, ip, user agent, correlation id, metadata, time)` over canonical JSON. Editing, deleting or reordering any entry breaks every later hash, which `GET /businesses/:businessId/audit-logs/verify` reports with the first broken sequence number. In PostgreSQL, a trigger blocks `UPDATE`, `DELETE` and `TRUNCATE`, and the application role has `SELECT` and `INSERT` only. A chain protects against silent edits by someone without write access to the whole table; it does not replace backups or off-site log shipping.

## Row-level security (PostgreSQL, not yet applied)

`business_members` and `audit_logs` have policies keyed on `app.business_id` (and `app.user_id` for a person's own memberships). The adapter must connect as the non-owner role `vap_app` and run each request in a transaction that sets those values with `set_config(..., true)`. Platform audit writes also set `app.platform`. `vap_member_count` is a security-definer function so platform administrators can see member counts without reading member rows.

## Not verified

The Prisma schema and the SQL were written without network access. Before relying on them, run `prisma validate`, apply the migration to a scratch PostgreSQL, run `prisma migrate diff` to confirm no drift, and run the tenant isolation tests against the PostgreSQL adapter.

## Tables in Phase 3 (`0003_voice`)

| Table | Purpose |
|---|---|
| customers | Tenant-scoped profile: E.164 number, name, language, preferred calling window |
| contact_consents | Consent per purpose with basis, source and time; history is kept, the latest record wins |
| suppression_entries | Opt-out and Do Not Call, scope all or non-essential, lifted entries kept |
| contact_policies | Quiet hours, working hours, holidays, limits, budget, pause; one row per workspace |
| campaigns | The order confirmation campaign per environment: delay, retry gaps, spoken details, care number |
| voice_scripts, audio_assets, pronunciations | Prompt versions, recordings with quality checks, spoken respellings |
| provider_accounts | Provider per workspace and environment: sealed webhook secret, capabilities, rates, limits, breaker state |
| calls, call_jobs, call_attempts | Logical call with its state; the waiting job; each dial attempt |
| call_events | Append-only history: state changes, callbacks (with their reply), checks, ignored callbacks. Unique callback id per workspace |
| callback_requests | Left when nobody could take a transfer |
| usage_records | Append-only ledger of attempts and connected seconds with cost |
| platform_settings | Global emergency stop |

A partial unique index allows one active call per order and purpose. `call_events` and `usage_records` have the same append-only trigger as `order_events`. Not applied to PostgreSQL yet (see the Phase 3 README).

## Tables in Phase 6 (`0006_ai_voice_agent`)

| Table | Purpose | Notes |
|---|---|---|
| ai_agents | One assistant profile per workspace and environment | Unique per (business, environment); `enabled`, `config_version`, `config`, last passed evaluation |
| ai_agent_versions | Every configuration version | Append-only; a conversation keeps its version |
| ai_knowledge_articles | Approved Bangla knowledge | Draft, approved or archived; editing an approved article returns it to draft |
| ai_conversations | One per dial attempt | Unique on `attempt_id`; status, result, summary, cost, usage, guard flags; `transcript_purged_at` |
| ai_turns | What was said, per turn | Not append-only on purpose: the text is cleared when retention ends; intent and confidences stay |
| ai_tool_calls | Every tool call, executed or refused | Append-only; holds no customer words |
| ai_usage_records | AI usage and estimated cost | Append-only; one row per conversation and kind |
| ai_evaluations | Evaluation runs and gate results | Append-only |
| ai_reviews | Human review scores and labels | One per reviewer per conversation |
| ai_audio_cache | Generated audio for fixed lines | Private to the workspace; unique per (business, hash) |

All ten carry `business_id` and row-level security; the call worker may read and write the tables its callback processing needs. `support_tickets.source` also accepts `ai_agent`.

## Phase 8 part 2 tables (migration `0009_connectors`)

| Table | Purpose | Notes |
|---|---|---|
| connectors | One connected system: category, direction, status, inbound authentication, sealed secrets, mapping rules, outbound destination and rules, circuit state | Unique per (business, environment, name); attached to a website; secrets only as `_sealed` columns and a hint |
| connector_requests | One row per request received: result, reason, rule, event name, delivery id, event record, masked-on-read body | Body is blanked by erasure and retention; rejected requests keep no body |
| connector_deliveries | One row per event sent: status, attempts, next attempt, last answer | Unique per (connector, event, rule); no body is stored |

All three carry `business_id` and row-level security; the worker may read and write them for delivery processing.

## Phase 8 part 3 tables (migration `0010_insights`)

| Table | Purpose | Notes |
|---|---|---|
| product_groups | A workspace's own product categories: a name and rules on item SKU or name | Unique per (business, name); archived, not deleted |
| insight_settings | Anomaly sensitivity, scan and notice switches, minimum data for advice | One row per workspace; defaults apply until saved |
| experiments | A comparison of two versions of one prompt: slot, versions, split, planned calls, status, decision, kept result | Unique per (business, environment, name); versions reference voice scripts |
| experiment_assignments | Which version a call was given | Unique per (experiment, call); ids only, removed when the call is purged |
| anomalies | One record per unusual reading: reading, where, level, status, numbers, times, detections | Readings and account names only, no personal data |

All five carry `business_id` and row-level security; the worker may read and write them for the periodic scan.

## Phase 8 part 4 tables (migration `0011_marketplace_languages`)

| Table | Purpose | Notes |
|---|---|---|
| marketplace_listings | A listing: words, kind, category, languages, visibility, share code, status, install and rating counts | Not tenant owned (shared catalogue like plans); unique slug and share code; `publisher_business_id` empty for official listings; the application decides who may change a row |
| marketplace_versions | Immutable versions of a listing: portable definition, settings, requirements, scan result, hash, review decision | Unique per (listing, version) |
| marketplace_installs | What a workspace installed: version, environment (`workspace` for prompts), workflow or prompt ids, settings used, source (install or update) | Tenant owned, row-level security |
| marketplace_reviews | One review per workspace and listing | Tenant owned; visible reviews are readable by every workspace |
| marketplace_reports | Reports to the platform team | Tenant owned |
| workspace_languages | A workspace's languages: on or off, review state, reviewer name, date, note | Unique per (business, code); tenant owned |
| language_settings | Default language and whether calls follow the customer's language | One row per workspace; tenant owned |

Nothing existing was altered, so the previous release keeps working against this schema.

## Phase 8 part 5 table (migration `0012_auth_lockouts`)

| Table | Purpose | Notes |
|---|---|---|
| auth_lockouts | Consecutive failed sign-ins and second-step codes, per account and per address | Platform level, no workspace; holds a keyed hash of the key, a count and the lock time; unique on the hash; old rows are removed by maintenance |

Additive only. The PostgreSQL adapter must lock the row, or use one upsert, when it counts a failure.
