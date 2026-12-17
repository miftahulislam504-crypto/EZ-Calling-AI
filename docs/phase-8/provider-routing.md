# Provider routing and failover

Plan 6.3. Dashboard: Integrations, Voice providers, "Provider routing and failover".

## The route

One route per workspace and environment. Without a route, selection works as before: the account named on the campaign, then the default account, then the others.

| Field | Meaning |
|---|---|
| Strategy | `priority`: in the order set. `lowest_cost`: cheapest estimated one minute call first. `best_health`: highest health score first. `weighted`: shared by weight |
| Members | Provider accounts of the same environment. Each has a priority, a weight (1 to 100), "in use" and the purposes it is cleared for (transactional, promotional) |
| Required capabilities | Every account used must have these, in addition to keypad input |
| Strict | Off: an active account that is not a member can still be used after the members. On: only members |
| Respect the campaign account | A campaign that names an account keeps using it first |
| Status | `active` or `paused`. A paused route is ignored |

A member that is turned off, or not cleared for the purpose of the call, is never used, even when strict is off.

## What the route does not change

An account whose circuit is open or whose concurrency or rate limit is used up is skipped. A call moves to another account only when it is certain that no call was created at the first one: a timeout is reconciled with the provider first, so a customer is never called twice.

## Health, cost and advice

| Endpoint | Returns |
|---|---|
| `GET /provider-health` | Per account over a window (default 24 hours): attempts, answered, refused, timeouts, answer rate, setup time, observed cost, score |
| `GET /provider-costs` | Configured rate and billing step against what the provider charged; the cheapest account |
| `POST /provider-route/preview` | A dry run for a kind of call: which account would be used and why each other account would not |
| `GET /provider-route/advice` | Advice: single provider, no route, unhealthy account, open circuit, cheaper healthy account, account outside a strict route |

Health scores use the last 24 hours of real attempts. An account with fewer than 10 attempts scores 70, so it is neither trusted nor punished. Estimates use the rates saved on the account and are not an invoice; compare them with the provider's.

## Permissions

`routing.read`: owner, admin, supervisor. `routing.manage`: owner, admin. Every change is written to the audit log (`provider_route.created`, `provider_route.updated`, `provider_route.removed`).
