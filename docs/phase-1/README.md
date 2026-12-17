# Phase 1: Platform Foundation

Exit criterion from the plan: a secure workspace and a deployable backend foundation.

**Status: deliverables built and tested; exit gate OPEN.** The secure workspace works end to end and is verified, including in a real browser. "Deployable" is only partly true: the PostgreSQL and Redis adapters, the Docker images and the CI workflow could not be built or run here (no network, no Docker), so they are written but unverified.

## What was built

| Plan item | Result |
|---|---|
| Monorepo and coding standards | npm workspaces layout, `.editorconfig`, `docs/coding-standards.md`, `npm run lint` with architecture rules (module boundaries, no HTML injection, no inline styles, no console, no direct env access, no emoji), TypeScript `checkJs` typecheck, clean |
| Modular backend | `apps/api`: audit, users, businesses, members, auth, permissions, observability modules behind one request pipeline. Built without NestJS (see Deviations) |
| Dashboard foundation | `apps/dashboard`: English single-page app with the 14 navigation areas, premium light and dark design, responsive layout, strict CSP. Built without Next.js (see Deviations) |
| PostgreSQL and Prisma | `prisma/schema.prisma`, `0001_foundation/migration.sql` (constraints, append-only audit trigger, row-level security), migration gate, drift test across schema, Prisma and SQL. **Not applied to a database** |
| Redis and BullMQ | Queue port with a tested memory driver (delay, retry with backoff, idempotent ids, dead letters, replay, concurrency, graceful close); BullMQ driver written, **not run** |
| Authentication and tenant model | Registration modes, scrypt passwords with policy and lockout, server-side sessions with device list, TOTP two-step verification with recovery codes, workspaces with switching, timezone and locale, suspension, tenant guard |
| RBAC and audit log | Eight roles and 42 permissions enforced on the server for every route; grant rules and last-owner protection; hash-chained append-only audit log with verification, filters and pagination |
| CI/CD and environments | `.github/workflows/ci.yml`, Dockerfiles, `docker-compose.yml`, strict configuration for staging and production, graceful shutdown. **Not run** |
| Logging and monitoring | JSON logs with correlation id and redaction, Prometheus metrics, liveness and readiness, status endpoint, error reporter port, example alert rules |

## Verification

| Check | Result |
|---|---|
| `npm test` | 179 tests, all passing (178 without a browser, plus 1 browser test when Playwright is available) |
| `npm run lint` | passes |
| `npm run typecheck` | passes (TypeScript `checkJs`) |
| `npm run migrations:check` | passes |
| `docs/openapi.json` | generated from routes, drift-tested |
| Browser run (Chromium via Playwright) | Register, create workspace, two-step gate, recovery codes, team, roles, settings, audit verification, platform administration, dark mode, mobile menu, sign out and sign in with a second factor; no console errors and no CSP violations |
| Screenshots | `docs/phase-1/screenshots/` |

Test areas: password hashing, RFC 6238 TOTP vectors, secret box tampering, validation and phone normalization, logger redaction, metrics format, configuration fail-fast, queue behaviour, authentication and lockout, MFA replay and limits, sessions and devices, CSRF, role matrix against the server, assignment rules, tenant isolation (cross-workspace reads, writes, ids, injected fields, platform admin without implicit access), audit tampering detection, atomic rollback, HTTP hardening (limits, headers, CORS, rate limit, error envelope, metrics access), graceful shutdown, file store persistence, process start and SIGTERM, dashboard server (traversal, CSP, proxy), database drift, OpenAPI drift, lint rules, traceability.

## Run it

```bash
npm run start:api          # terminal 1
npm run start:dashboard    # terminal 2, then open http://localhost:3000
```

The first account created becomes the platform administrator. Create a workspace, then turn on two-step verification (required for owners and admins). Data is kept in `./data/store.json` (development only). Set `STORE_DRIVER=memory` for a throwaway run.

## Deviations from the plan, and why

1. **No NestJS, Next.js, Prisma or BullMQ in the running code.** The environment has no network, so they could not be installed or tested. Instead of shipping untested framework code, the foundation uses dependency-free Node with the same module boundaries and ports, and the swap path is documented in `docs/architecture.md`. This is a real gap against the plan, not an equivalent.
2. **Plain JavaScript with JSDoc types** checked by TypeScript instead of `.ts` files, consistent with Phase 0 tooling and runnable without a build step.
3. **No separate worker processes yet.** The only job (maintenance) runs in the API process through the queue port. Separate scheduler, call, webhook and workflow workers need a shared database and Redis; they start in Phase 2 and 3.
4. **Members are added by email to an existing account**, not by invitation. Email invitations are Phase 7 (plan 4.1 invitations).
5. **No email verification and no password reset by email.** There is no mail provider yet. Administrators create accounts with a temporary password that must be changed at first sign-in. Recovery of a lost authenticator is a documented administrator procedure.
6. **Platform administrators cannot read workspace data** unless they are also members. The plan says "platform-wide administration" without defining data access; least privilege was chosen.

## Open items (needs your action or network access)

| Item | Needed from |
|---|---|
| Enable network access for the build environment, then install `@nestjs/*`, `next`, `prisma`, `@prisma/client`, `bullmq`, `pg` or use Prisma only | Project owner |
| Implement the PostgreSQL store with Prisma and run the whole suite against it (the same tests must pass) | Phase 1 follow-up, after network |
| Apply the migration to a scratch PostgreSQL; run `prisma validate` and `prisma migrate diff` | Phase 1 follow-up |
| Run the queue behaviour tests against Redis with the BullMQ driver | Phase 1 follow-up |
| Build the Docker images and run `docker-compose.yml`; run the CI workflow | Phase 1 follow-up |
| Decide the framework path: keep this foundation and add adapters, or port modules to NestJS and Next.js (about the same work either way, because boundaries are already enforced) | Project owner |
| Compliance answers C-01 to C-18 in writing; real-network provider test (Phase 0 gate) | Project owner |

## Owner decisions applied

OD-01 to OD-11 were confirmed on 2026-11-23. OD-04 quiet hours: no calls 23:00 to 07:00 in the business timezone (legal confirmation still pending); the value appears in the dashboard text for campaigns and workspace settings and becomes enforced configuration in Phase 3.
