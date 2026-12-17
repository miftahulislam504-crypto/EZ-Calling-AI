# Security and Compliance

Plan reference: section 15. Phase 0 covers the compliance questions (`docs/phase-0/06-number-caller-id-compliance.md`) and the webhook signature helper. The remaining controls are scheduled as follows.

| Area | Control | Phase |
|---|---|---|
| Application | HTTPS, RBAC and least privilege enforced in the backend, MFA for owner and admin, session management | 1 |
| Tenant isolation | Backend guard plus database-level enforcement, isolation tests | 1 |
| Secrets | Encrypted provider secrets, API key hashes, secret manager in production | 1, 2 |
| Integration | Signed webhooks with timestamp and replay protection, idempotency, rate limits | 2 |
| Voice and privacy | Consent by purpose, suppression, quiet hours, recording off by default, retention per data type, export and deletion | 3, 4 |
| Supply chain | Dependency and container scanning, backup encryption | 1, 4 |
| Audit | Audit log for administrative actions, PII access logging | 1 |

Legal note from the plan: consent and opt-out controls are not a substitute for legal approval. Qualified legal or compliance advice and a licensed provider are required before launch.

## Phase 1 implementation status

| Control (plan section 15.1) | State | Evidence |
|---|---|---|
| RBAC and least privilege enforced in the backend | Built | Role catalog in `packages/contracts`; `tests/integration/rbac.test.mjs` checks every role against the server |
| Tenant isolation in backend and database | Backend built and tested; database row-level security written, not applied | `tests/integration/tenant-isolation.test.mjs`; `prisma/migrations/0001_foundation/migration.sql` |
| MFA for owner and admin | Built | TOTP (RFC 6238 vectors tested), replay protection, hashed single-use recovery codes, enforced on every privileged route |
| Secure sessions and cookies | Built | HttpOnly, SameSite=Lax, `__Host-` prefix and Secure when enabled; hashed tokens; idle and absolute expiry; device list and revoke |
| CSRF, CORS, security headers, CSP | Built | CSRF token, Origin and Sec-Fetch-Site checks, strict CSP without inline script or style |
| Input validation | Built | Strict schemas reject unknown fields; body size and type limits |
| Rate limits and lockout | Built (in memory) | Per-client buckets; lockout is identical for unknown accounts; a shared Redis limiter is needed for several instances |
| Password storage and policy | Built | scrypt with per-user salt, 12 character minimum, blocklist, no personal identifiers, timing-equalised sign-in |
| Encrypted secrets | Built | AES-256-GCM, purpose-bound keys, row-bound context, key rotation |
| Audit logging | Built | Hash-chained, append-only, verified in the UI and API |
| Sensitive data out of logs | Built | Key-based redaction and phone masking, tested |
| Dependency and container scanning, secret manager, backup encryption | Not done | Needs network access, CI and infrastructure; Phase 1 follow-up and Phase 4 |
| Penetration test and external review | Not done | Recommended before any public launch |

## Phase 2 implementation status

| Control | State | Evidence |
|---|---|---|
| API keys stored as hashes, shown once, scoped, expiring, revocable, rotatable with a grace period | Built | `tests/integration/integration-management.test.mjs` |
| Credential errors do not reveal which keys exist; failed attempts throttled per address | Built | same file |
| Keys are not ambient credentials: cookies do not authenticate API calls, browser cross-site calls are refused | Built | same file |
| Signed webhooks (HMAC-SHA256, timestamp, two signatures during rotation) and optional signed requests with replay window | Built | `tests/unit/integration-security.test.mjs`, `tests/integration/webhook-delivery.test.mjs`, `event-ingestion.test.mjs` |
| Signing secrets sealed at rest (AES-256-GCM), never returned after creation, never in logs or the audit trail | Built | delivery and management tests |
| Server-side request forgery guard for webhook targets (https, public addresses, checked when saved and again when connecting) | Built | `tests/unit/integration-security.test.mjs`, delivery test with a rebinding lookup |
| Data minimisation: strict event schemas refuse fields a call does not need | Built | `tests/contract/event-contract.test.mjs` |
| PII in the event log and orders masked; viewing detail is recorded as access to personal data | Built | ingestion tests |
| Idempotency, replay protection and dead letters; replay is authorised and audited | Built | ingestion and delivery tests |
| Tenant isolation for every new route; row-level security written for every new table | Backend tested; database not applied | management tests; `database-drift.test.mjs` |
| Test environment never places real calls | Rule recorded; enforced when calls exist (Phase 3) | `docs/integration-guide.md` |
| Dependency and container scanning, secret manager | Not done | Needs network and infrastructure |

Phone numbers and names are personal data. Event payloads are stored as received (needed for replay) and shown masked. A retention period for events, orders and delivery history, and customer export and deletion, are Phase 3 and 4 work and must be defined before live use.

Consent, quiet hours (owner default 23:00 to 07:00, to be confirmed by legal advice), recording policy and retention remain Phase 3 and 4 work, and the compliance answers C-01 to C-18 are still owed in writing.

## Phase 3 implementation status

Built: the business and purpose are spoken at the start of every call; consent per purpose with source and time and a history; opt-out and Do Not Call that stop waiting calls at once; quiet hours, limits and pause checked before every attempt; transactional only (promotional calling is not built); call recording is not built and stays off; recordings of prompts are never public (signed links that expire in 10 minutes); provider callbacks are signed and replay protected; provider secrets sealed at rest and shown once; call history and the usage ledger are append-only; opening a customer record is logged as access to personal data; phone numbers are masked in every list.

Still open: legal confirmation of quiet hours, caller ID and consent basis for Bangladesh; retention periods, export and deletion for calls, consent and recordings (Phase 4); the checkout consent wording (OD-08).

## Phase 6 implementation status

Built and tested against sandbox models; see `docs/phase-6/ai-safety.md` for each rule, where it is enforced and which test proves it.

- The assistant says it is automated and names the business at the start of every call (a fixed line).
- Nothing about an order is said before the caller confirms the last digits of the order number; digits are read by the platform.
- Card numbers, one-time codes, passwords, PINs and national IDs said aloud are removed before storage; the assistant never asks for them (checked on every reply).
- Attempts to steer the model are refused and counted; the model cannot run a tool the intent does not allow; there are exactly six tools.
- A cancellation, refund or address-change request is only recorded after the customer's explicit yes, only when the order state allows it, and only as a ticket. Nothing is changed.
- Words and summaries have separate retention periods; export and erasure include them; reading the words needs `calls.recordings.read` and is audited.
- The assistant cannot be switched on for live calls while a sandbox model is installed, or without a passed evaluation of the current configuration, or without two written confirmations.

Open: the legal basis for storing transcripts and the wording of the disclosure must be checked by a lawyer for each business; the real model and the real provider have not been tested (`docs/phase-6/README.md`, AI-01 to AI-06).

## Phase 8 part 2 implementation status

| Control | State |
|---|---|
| Public connector address | Authenticated by the connector's own signature or secret (constant-time comparison, rotation with a grace period, replay window for the platform format); rate limited by the API-key bucket; failed checks store no body and are capped |
| Secrets | Inbound secret and destination credential sealed with the secret box; never returned after creation; never in logs, audit entries or the request log |
| Destination checks | Same URL guard as webhook endpoints (no private addresses, https in production) |
| Personal data in logs | Request bodies are stored for replay, shown masked, access audited as personal data, blanked on customer erasure and by retention. Delivery logs keep no body |
| Tenant isolation | `business_id` on all three tables with row-level security (not yet run against PostgreSQL); every route checks the owner of the connector |
| Prototype pollution | Mapping paths cannot reach `__proto__`, `constructor` or `prototype`; reads follow own properties only |
| Open | Migration 0009 on PostgreSQL; a live test against a real system |
