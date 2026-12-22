# Product Requirements (summary)

Full source: `docs/plan/voice-automation-platform-advanced-plan.md`. This summary is for orientation; the plan remains the authority and `docs/feature-traceability.md` tracks every capability.

## Release status (version 0.8.0, 22 December 2026)

All plan phases 0 to 8 have been built and tested against sandbox providers and models. The platform is **not** ready for real customers: see `docs/release/go-live-checklist.md`.

## Product

EZ Calling AI is an API-first, multi-tenant voice automation platform. First deployment: private platform for the owner's Custom E-commerce Website. Later: multi-business SaaS. Primary market and language: Bangladesh, Bangla voice first, multilingual-ready.

## Language policy (owner instruction)

- Product UI and UX: English only.
- Conversation with the owner, spoken voice prompts, and AI training and evaluation material: Bangla.
- No emoji anywhere in code, documents or UI (enforced by `tests/unit/no-emoji.test.mjs`).
- Design goal for the dashboard: smooth, premium look (applied from Phase 1).

## Release boundaries

| Release | Content | Phases |
|---|---|---|
| Foundation (private MVP) | Order events, 60-minute delayed confirmation, Bangla call, DTMF 1/2/3, agent transfer, retries, quiet hours, logs, webhook sync, basic reports | 1 to 4 |
| Advanced | Workflow builder, campaigns, agent routing, multi-provider, analytics, templates, SMS/WhatsApp fallback | 5, 8 |
| AI voice | STT, controlled AI agent, knowledge retrieval, handoff, evaluation | 6 |
| SaaS | Self-service onboarding, billing, quotas, developer portal | 7 |

## Final MVP definition

The platform receives an order event from the owner's website, checks eligibility and consent, and places a Bangla voice call at the scheduled time (default 60 minutes later). Key 1 confirms the order, key 2 transfers to customer care, key 3 creates a cancellation request under the cancellation policy. No answer triggers the configured retry. Every call, attempt, response and status change is visible in the dashboard and synchronized to the website by webhook.

## Explicitly out of initial scope

Building a telecom network or SIM gateway; unverified bulk or predictive dialing; unrestricted AI calling; voice cloning without rights and consent; autonomous AI decisions on sensitive actions; microservices before a scaling need; native mobile apps before the web platform is validated.

## Build priority

P0: provider real-network proof, tenant-safe foundation, website integration, queue and delayed scheduler, outbound call with DTMF, webhooks and idempotency, retry with quiet hours and opt-out. P1: agent transfer, call logs and analytics, spend and concurrency controls, monitoring and recovery. P2: workflow builder, multi-provider routing, SaaS billing. P3: AI voice agent, omnichannel, optimization.
