# EZ Calling AI

EZ Calling AI is an API-first, multi-tenant voice automation platform. First deployment: private platform for the owner's Custom E-commerce Website (automated Bangla order confirmation calls). Later: multi-business SaaS.

Source plan: `docs/plan/voice-automation-platform-advanced-plan.md`. Quick start: copy `.env.example` to `.env` is optional; run the two start commands below and open http://localhost:3000. Progress and decisions: `Progress.md`. Capability tracking: `docs/feature-traceability.md`.

## Current state

Version 0.8.0. Everything runs against sandbox providers and models. **Not ready for real customers**: `docs/release/go-live-checklist.md` lists what is missing. Documentation index: `docs/README.md`.

- Phase 0 (discovery and technical validation): documents and validation tooling complete; real-network provider test pending. See `docs/phase-0/README.md`.
- Phase 1 (platform foundation): secure API, tenant model, roles, two-step verification, audit log, observability, queue port and the English dashboard are built and tested. NestJS, Next.js, Prisma and BullMQ could not be installed, so the foundation runs on dependency-free Node with the same boundaries; the PostgreSQL and Redis adapters are open items. See `docs/phase-1/README.md`.

- Phase 3 (reliable voice MVP): provider adapter and sandbox, call state machine, scheduler and call worker, fixed IVR, retry and contact policy, Voice Studio, campaigns, usage. See `docs/phase-3/README.md`.
- Phase 4 (agent and operations): agents and transfer routing, live monitor with real-time stream, failure queue, operational controls, alerts and incidents, cost dashboard, operations analytics, data retention, export and erasure. See `docs/phase-4/README.md` and `docs/phase-4/decisions.md`.
- Phase 5 (advanced workflow platform): workflow engine and visual builder, versions and publish gate, templates for every use case, schedules and segments, messaging, tickets and notifications. See `docs/phase-5/README.md`.
- Phase 6 (AI voice agent): a controlled Bangla voice assistant inside workflow calls with disclosure, identity check, six tools, approved knowledge, hand-over, evaluation and a release gate, cost limits, retention controls. Built and tested against sandbox models; the real model and the streaming proof of concept are open items. See `docs/phase-6/README.md`.
- Phase 8 (scale and ecosystem), all five parts built (version 0.8.0). Part 3: analytics and optimization. Part 4: marketplace, regional languages, client libraries. Part 5: several-instance support, proven only in simulation (`docs/phase-8/high-availability-and-scale.md`). Parts 1 and 2: multi-provider routing and failover, the advanced contact center (skills and skill routing, wait queue, warm transfer, dispositions and notes, screen-pop, supervisor wall, quality review and coaching, softphone session), and connectors for CRM, ERP, payment, courier, store and team chat systems with the inbound webhook trigger and staff email copies. See `docs/phase-8/README.md` and `docs/phase-8/connectors.md`.

## Conventions

- UI and UX: English only, smooth and premium look. Voice prompts, owner conversation and AI training material: Bangla.
- No emoji anywhere (enforced by a test).
- Follow the existing architecture; do not rewrite working modules; reuse existing components; implement only the requested task; run the relevant tests; update `Progress.md`.
- Phase 2 (integration and event layer): websites, API keys, signed webhooks, event ingestion with idempotency, order mirror and lifecycle, transactional outbox, delivery with retries, dead letters and replay, health monitor, and the Integrations and Orders and Events pages are built and tested, including in a real browser. See `docs/phase-2/README.md` and `docs/integration-guide.md`.
- Every phase ends with a full project zip.

## Commands

```text
npm run start:api        # API on http://127.0.0.1:4000
npm run start:dashboard  # dashboard on http://localhost:3000 (open this one)
npm run scale:plan -- --orders-per-day 2000   # sizing estimate
npm test                 # all tests (Node 20 or newer, no dependencies needed)
npm run verify           # lint, migration gate and tests
npm run lint             # architecture and security rules
npm run typecheck        # TypeScript checkJs (needs `npm install` for typescript)
npm run openapi          # regenerate docs/openapi.json
npm run migrations:check # database migration gate
npm run phase0:capture   # provider webhook capture server
npm run phase0:analyze   # analyse captured callbacks
npm run phase0:cost      # cost and concurrency model
npm run phase0:score     # provider selection gate scoring
```

## Layout

```text
apps/api/                # modular monolith: audit, users, businesses, members, auth, permissions, observability
apps/dashboard/          # English dashboard (static app, shared contracts, API proxy)
packages/contracts/      # roles, permissions, navigation, error contract (shared with the browser)
packages/security/       # password hashing, TOTP, secret box, tokens
packages/observability/  # logger with redaction, metrics, health, error reporter
packages/validation/     # strict schemas, E.164 phone normalization
packages/config/         # validated configuration, fail-fast in staging and production
packages/queue/          # queue port, memory driver, BullMQ driver (not yet run)
packages/provider-sdk/   # capability keys, selection gate, webhook signature
packages/language-kit/   # English spoken numbers, prompt packs for English and regional varieties, translations
packages/marketplace-kit/ # private-data scan, portable workflows, settings, differences, ratings
sdks/                    # public API SDKs: Node.js, Python, PHP (preview 0.1.0)
infrastructure/          # Dockerfiles, monitoring examples, Phase 0 validation tooling
prisma/                  # schema and migration (written, not yet applied to PostgreSQL)
docs/                    # plan, requirements, traceability, phase documents
tests/                   # unit, integration, contract, e2e, load, fixtures
```
