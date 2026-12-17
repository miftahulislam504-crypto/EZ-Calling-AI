# Phase 7: Multi-business SaaS

Plan section 20, Phase 7, and section 2.4. Built and tested against the sandbox: a second business can sign up, set itself up, be verified, choose a plan, invite its team, pay, get support and watch the platform status, all from the English dashboard. Nothing real is charged and no mail leaves the machine until the adapters in `adapters.md` terms are installed.

Exit criterion of the plan: independent businesses can safely onboard, integrate, operate and pay. The first four are proven here against the sandbox; paying for real needs a payment gateway and a real mail adapter (decisions D7-04, D7-05).

## Two modes

| Mode | Setting | What it means |
|---|---|---|
| Private | `SAAS_MODE=private` (default) | One business on its own deployment. No plans, quotas or verification gates. Workspaces get the internal plan (no limits, no charges). Everything from Phase 1 to 6 behaves exactly as before. |
| SaaS | `SAAS_MODE=saas` | Many businesses. A new workspace starts a 14 day free trial. Plans, quotas, business verification, caller ID approval and the billing job are enforced on the server. |

Workspaces that existed before billing was switched on keep the internal plan until a platform administrator assigns another.

## What was built

| Area | Built |
|---|---|
| Plans | Catalog with versions. A change writes a new version and retires the old one; subscribers keep what they signed up for until moved. Free trial, Starter, Growth, Business, and a hidden Internal plan. Platform administrators publish, retire and assign plans without a deployment. |
| Subscription | One per workspace: trialing, active, past due, suspended, cancelled, expired. Upgrade now with proration, downgrade at the end of the period (refused if the workspace uses more than the cheaper plan allows), cancel at the end of the period, negotiated price, extended trial. |
| Usage ledger | `billing_usage`, append-only, filled once per source row from `usage_records`, `ai_usage_records` and `messages` (live environment only). Raw units are rounded up to plan units once per period. Stored audio is a gauge read at period close. |
| Quotas and overage | Per plan, per unit. Policies: stop at the included amount (default), go over up to a spending cap, go over and bill. A unit the plan has no overage price for is never sold beyond the included amount. Warnings at 80 and 100 percent, once each. |
| Invoices | Plan fee in advance, overage in arrears, one invoice per renewal, tax, numbered `INV-YYYY-NNNNNN`, the usage the invoice was built from is kept on it. Manual invoices and credits, void, write-off. |
| Payments and wallet | Prepaid wallet (append-only, never below zero) or pay by invoice. Gateway checkout through a port with a sandbox adapter and a signed callback. Manual payments a platform administrator records after a bank or mobile wallet transfer. |
| Unpaid accounts | Overdue invoice, then past due with a grace period (live calling stays on), then suspended (live calls, messages and new live resources off; dashboard, billing and export stay open; paying lifts it at once), then cancelled after 60 days. The workspace itself is only suspended by a platform administrator. |
| Onboarding | Setup checklist computed from real state. Business profile (identity fields lock after verification). Verification with documents (PDF, PNG, JPEG, checked by content), review queue, decisions with notes by email and bell, every document download audited. Caller ID approval. |
| Gates | Live API keys, live provider accounts and the live AI assistant need a verified business and an active subscription. Live calls are checked before every dial: restriction, verification, caller ID, concurrency, quota. Live messages are checked against quota. Seats, websites and other resources are capped per plan. |
| Team | Email invitations (one-time link, hashed, seven days, resend replaces the link, revoke), counted as seats, role ceiling enforced, new people can create an account from the link even when registration is closed. |
| Account recovery | Email confirmation and password reset (one-time, hashed, short life, no account enumeration, all sessions signed out on reset, three requests an hour). |
| Provider settings | Platform-managed provider account provisioned by an administrator for plans without their own provider; own provider is a plan feature. |
| Branding | Display name, accent colour, support contact and logo (PNG, JPEG or WebP, never SVG) for plans that include it; applied in the dashboard. |
| Support | Requests with number, topic, priority, first-response target (halved on priority support), thread, internal notes, assignment, resolve, rating, auto-close; platform queue with overdue first. |
| Status page | Public `/status.html` from `/api/v1/public/status`: component states from open incidents and the API health check, incidents and maintenance with updates that only move forward, 90 days of history. |
| Developer portal | Public `/developers.html`: quickstart, authentication, an endpoint reference built from the live routes, webhook events with samples, signature verification in three languages, error catalog, request console, changelog and versioning policy, plans and limits. |
| Platform administration | Subscriptions with revenue, receivables and trials, plans, tax and payment terms, invoices and payments, verification and caller ID review, support queue, status page, mail outbox and sandbox inbox, reconciliation of provider cost. |

## Routes

About 100 new routes; see `docs/openapi.json` (regenerated) and `/api/v1/public/openapi.json` for the integration part. New permissions: `support.read`, `support.manage` and the platform permissions `platform.billing.read`, `platform.billing.manage`, `platform.verifications.review`, `platform.support.manage`, `platform.status.manage`. Billing writes stay with the owner alone.

## Hooks in earlier modules

Kept to one or two lines each: workspace creation starts the subscription; adding a member, creating a website, a live API key, a live provider account and enabling the live AI assistant call the plan gates; the call executor and the message sender call the live gates; registration sends the confirmation email on a SaaS deployment; `/auth/config` reports the mode. Nothing else in Phases 1 to 6 changed.

## How to run

```
SAAS_MODE=saas REGISTRATION_MODE=open ALLOW_SANDBOX_MAIL=true npm run dev
```

The first account becomes the platform administrator. Create a second account and a workspace to see the trial. In the test environment, `/api/v1/admin/mail/sandbox` (and Platform administration, Mail) shows what the sandbox adapter received, including invitation and reset links. `POST /api/v1/admin/billing/run` runs the billing job at once.

## Tests

39 integration tests (billing 13, onboarding 7, team and recovery 5, support, status, developer data and sign-in configuration 6, gates, role matrices, isolation and database rules 8, including 2 matrices over about 70 routes), 9 unit and contract tests, 1 browser test across about 26 screens. Total for the project: 700. See `Progress.md` for the totals.

## What is not done

| Item | Why |
|---|---|
| Real payment gateway (bKash, Nagad, SSLCommerz or similar) | Needs your choice and merchant account (D7-04). The port, the signed callback and the sandbox adapter are in place. Until then, record manual payments. |
| Real mail adapter | Needs your choice (D7-05). The outbox and the port are in place; links are never stored, so a real adapter must be called inline. In staging and production SAAS_MODE=saas refuses to start on the sandbox adapter. |
| Real prices, quotas and tax rate | The numbers are placeholders (D7-01, D7-03). Change them in Platform administration, Plans, without a deployment. |
| Refund to the original payment method | Refunds are wallet credits (adjustments). Money back to a card or wallet is done outside the platform. |
| Closing a workspace and erasing its data | Not in the plan list for Phase 7; needs a retention decision (D7-12). A cancelled workspace keeps its data. |
| Multi-provider routing, a marketplace of workflow templates, SDKs | Phase 8. |
| Per-workspace live provider adapters | None exist yet (the Phase 0 provider test is open), so live calls cannot be placed even by a verified, paying workspace. The gates are tested on the call path with the same input a live call would carry. |
| PostgreSQL | Migration `0007_saas` and its row-level security are written SQL, checked against the schema definitions by the drift test, and not run (no network), like earlier migrations. Wallet and invoice numbering need row locks on PostgreSQL (see decisions D7-13). |
