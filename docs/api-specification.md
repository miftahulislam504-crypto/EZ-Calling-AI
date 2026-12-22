# API Specification

Plan references: section 11. The machine-readable contract is `docs/openapi.json`, generated from the live route table with `npm run openapi` and checked for drift by `tests/contract/openapi.test.mjs`. Every operation lists its summary, tag, required permission and the roles that hold it.

## Conventions

- Base path `/api/v1`. Operations endpoints `/health/live`, `/health/ready` and `/metrics` are outside the version prefix.
- JSON only. A request body must be `application/json`, at most `MAX_BODY_BYTES` (1 MiB by default), with no unknown fields.
- Authentication: HttpOnly session cookie set by sign-in or registration. State-changing requests also need the `x-csrf-token` header (returned by sign-in and `GET /session`) and must come from an allowed origin.
- Correlation: send `x-correlation-id` (8 to 100 characters of letters, digits, `.`, `_`, `:`, `-`) or one is generated; it is echoed in the response header, every log line and every audit entry.
- Errors share one envelope and never include stack traces:

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "The request is not valid",
             "details": [{ "path": "password", "message": "must be at least 12 characters" }],
             "correlationId": "cor_..." } }
```

- Rate limits: `ratelimit-limit` and `ratelimit-remaining` headers; 429 with `retry-after`.
- Pagination: `limit` (1 to 100) and opaque `cursor`; responses carry `nextCursor`.
- Two kinds of caller. The dashboard uses a session cookie and a CSRF token on `/businesses/:businessId/...` routes. Business systems use `Authorization: Bearer <API key>` on the routes tagged Integration API; the key decides workspace, website and environment, and each route requires a scope.
- Idempotency: write calls accept `Idempotency-Key`; the same key with the same content returns the original result (`Idempotent-Replayed: true`), with different content it is a 409.
- Signed webhooks and signed requests: `x-vap-signature: t=<unix>,v1=<hex>`, HMAC-SHA256 over `<t>.<raw body>`, 5 minute tolerance. See `docs/integration-guide.md`.
- Rate limit headers `ratelimit-limit` and `ratelimit-remaining` are returned for API key calls; 429 carries `Retry-After`.

## Endpoint groups (Phase 1)

| Group | Endpoints |
|---|---|
| Authentication | `GET /auth/config`, `POST /auth/register`, `POST /auth/login`, `POST /auth/mfa/verify`, `POST /auth/logout`, `GET /session`, `POST /session/switch-business`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `POST /auth/sessions/revoke-others`, `POST /auth/password/change` |
| Two-step verification | `POST /auth/mfa/enroll/start`, `POST /auth/mfa/enroll/confirm`, `POST /auth/mfa/disable`, `POST /auth/mfa/recovery-codes` |
| Users | `GET` and `PATCH /users/me` |
| Workspaces | `GET` and `POST /businesses`, `GET` and `PATCH /businesses/:businessId` |
| Members | `GET /roles`, `GET` and `POST /businesses/:businessId/members`, `PATCH` and `DELETE .../members/:memberId`, `POST .../leave` |
| Audit | `GET /businesses/:businessId/audit-logs`, `GET .../audit-logs/verify` |
| Platform administration | `GET` and `POST /admin/users`, `POST /admin/users/:userId/disable` and `enable`, `GET /admin/businesses`, `POST /admin/businesses/:id/suspend` and `reactivate`, `GET /admin/audit-logs` |
| Operations | `GET /health/live`, `GET /health/ready`, `GET /metrics` (token), `GET /system/status` |

## Endpoint groups (Phase 2)

| Group | Endpoints |
|---|---|
| Integration API (API key) | `POST /events`, `POST /orders`, `PATCH /orders/:ref`, `POST /orders/:ref/cancel`, `GET /orders/:ref`, `GET /integrations/health` |
| Websites | `GET` and `POST /businesses/:businessId/websites`, `PATCH .../websites/:websiteId`, `POST .../websites/:websiteId/rotate-signing-secret` |
| API keys | `GET` and `POST /businesses/:businessId/api-keys`, `POST .../api-keys/:keyId/rotate` and `revoke`, `GET .../api-usage` |
| Webhook endpoints | `GET` and `POST /businesses/:businessId/webhook-endpoints`, `PATCH .../webhook-endpoints/:endpointId`, `POST .../rotate-secret` and `test` |
| Deliveries | `GET /businesses/:businessId/webhook-deliveries`, `GET .../webhook-deliveries/:deliveryId`, `POST .../replay` |
| Event log | `GET /businesses/:businessId/events`, `GET .../events/:eventId`, `POST .../events/:eventId/replay` |
| Orders | `GET /businesses/:businessId/orders`, `GET .../orders/:orderId` |
| Dead letters | `GET /businesses/:businessId/dead-letters`, `POST .../replay` and `dismiss` |
| Integration health | `GET /businesses/:businessId/integrations/health`, `GET .../integrations/catalog` |

Permissions: reading integration data needs `integrations.read` (owner, admin, developer); managing needs `integrations.manage`, `apikeys.manage` or `webhooks.manage`; the event log, orders and dead letters need `events.read` (also supervisor, campaign manager and analyst roles per the role catalog). `docs/openapi.json` is generated from the route table and lists every route with its security scheme and required scope.

Workspace routes answer 404 to people who are not members, and 403 with `MFA_ENROLLMENT_REQUIRED` to owners and admins who have not enabled two-step verification.

## Endpoint groups (Phase 3)

Calls: list, overview, detail, cancel, start now, start a confirmation call for an order, callback requests. Campaigns: list, change, activate or pause, test call. Voice Studio: prompts, versions, publish, preview, recordings (upload, play, delete), pronunciations. Customers: list, detail, consent, preferred window. Contact policy: read, change, pause, resume, opt-out list. Voice providers: accounts, rotate secret, test. Reports: call report, usage. Platform: emergency stop.

Two public routes: `POST /provider-webhooks/{accountId}` (authenticated by the provider signature; the response carries call-control instructions) and `GET /media/audio/{audioId}` (authenticated by an expiring signature). See `docs/openapi.json` for all 119 operations.

## Endpoint groups (Phase 6)

All under `/businesses/{businessId}/ai`, documented in `docs/openapi.json` (tag "AI assistant"). Reading needs `voice.read` unless noted.

- Assistant: `GET overview`, `GET agent`, `PATCH agent` (`voice.manage`, new version), `POST agent/enable`, `POST agent/disable`, `GET tools`.
- Knowledge: `GET knowledge`, `POST knowledge`, `PATCH knowledge/{id}`, `POST knowledge/{id}/approve`, `POST knowledge/{id}/archive` (`voice.manage`), `POST knowledge/test`.
- Conversations: `GET conversations` and `GET conversations/{id}` (`calls.read`, no customer words), `GET conversations/{id}/transcript` (`calls.recordings.read`, audited), `POST conversations/{id}/review` (`calls.manage`).
- Quality: `GET evaluation`, `POST evaluation/run` (`voice.manage`), `GET quality` (`analytics.read`), `GET usage` (`billing.read`).
- Voice: `GET voices`, `POST tts/preview` (`voice.manage`), `GET tts/audio/{id}`.
- Streaming: `GET streaming-poc`, `POST streaming-poc/judge` (`voice.manage`).

Errors follow the common envelope. Enabling live returns `422` when a confirmation is missing and `409` when the model is a sandbox one or the evaluation has not passed for this configuration.

## Endpoint groups (Phase 8 part 3)

All under `/api/v1/businesses/:businessId/insights`. Reading needs `analytics.read` (agent metrics: `contactcenter.read`); every change needs `insights.manage`. Read views take `environment` (default `live`) and `days` (1 to 90).

| Group | Endpoints |
|---|---|
| Views | `GET overview`, `funnel` (`purpose`), `products`, `contact-time`, `segments`, `retries`, `roi`, `agents`, `workflow-comparison` (`a`, `b`), `recommendations` (`segmentId`), `forecast` |
| Anomalies | `GET anomalies` (`status`), `POST anomalies/scan`, `POST anomalies/:id/acknowledge`, `POST anomalies/:id/resolve` |
| Experiments | `GET experiments`, `POST experiments`, `GET experiments/:id`, `POST experiments/:id/start`, `pause`, `conclude`, `promote`, `DELETE experiments/:id` |
| Setup | `GET`, `POST`, `PATCH`, `DELETE product-groups`, `GET`, `PUT settings` |

Errors follow the usual shape. A change that conflicts with the state of an experiment or anomaly answers 409; an unknown id 404; invalid input 422.

## Phase 8 part 4: marketplace, languages and SDK catalogue

Routes are listed with their permissions in `docs/phase-8/marketplace.md` and `docs/phase-8/languages.md`. `docs/openapi.json` is regenerated and holds all of them.

| Group | Endpoints |
|---|---|
| Marketplace (workspace) | `GET marketplace`, `GET marketplace/listings/:id`, `GET .../reviews`, `POST .../install`, `GET marketplace/installs`, `POST marketplace/installs/:id/update`, `PUT`, `DELETE .../review`, `POST .../report`, `GET marketplace/mine`, `POST marketplace/check`, `POST marketplace/listings`, `POST .../versions`, `POST .../delist`, `POST .../relist` |
| Marketplace (platform) | `GET /admin/marketplace/queue`, `listings`, `listings/:id`, `reports`; `POST` decision, delist, restore, feature, review hide, report resolve |
| Languages | `GET languages`, `coverage`, `explain`, `:code/preview`; `POST :code/enable`, `:code/disable`, `:code/review`; `PUT default`, `settings`; `DELETE :code/review` |
| Public | `GET /public/sdks`: the SDK catalogue |
| Changed | The language of a customer in an order event accepts `bn`, `en`, `syl`, `ctg`, `rkt` (it was `bn` and `en`). The Voice Studio prompt routes take `language`. Workflow boxes that speak accept `translations`. All additions; nothing removed |

An unlisted listing or a listing of another workspace answers 404, never 403, so its existence is not revealed.
