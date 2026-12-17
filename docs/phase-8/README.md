# Phase 8: Scale and ecosystem

Plan section 20, Phase 8. Phase 8 is large, so it is built in parts. Each part ends with the full test suite green and a project zip.

Exit criterion of the plan: the platform supports a growing number of tenants and use cases with controlled operating cost.

## Parts

| Part | Plan items | State |
|---|---|---|
| 1 | Multi-provider routing and failover (6.3), advanced agent console and contact center (4.8), provider cost comparison and route advice (13.2, 13.3) | Built and tested against the sandbox. This document. |
| 2 | CRM and ERP connectors, inbound webhook trigger, additional channels (4.2, 4.5); the product renamed EZ Calling AI | Built and tested against the sandbox and a local receiver. `connectors.md` |
| 3 | Advanced analytics and optimization: funnel, outcomes by product, contact time, segments, ROI, best time to call, retry timing, script A/B tests, anomaly detection, forecasting (13.2, 13.3) | Not started |
| 4 | Workflow marketplace and templates, public API SDKs, regional language support (20) | Not started |
| 5 | High availability and scale: load and resilience at scale, shared queue and cache, final documentation, version 0.8.0 | Not started |

## Part 1: what was built

| Area | Built | Reference |
|---|---|---|
| Provider routing | One route per workspace and environment: members, four ordering strategies (priority, lowest estimated cost, best recent health, weighted share), purposes per member, required capabilities, strict or loose, pause and remove, a dry run that explains the choice, health and cost tables, advice | `provider-routing.md` |
| Skills | Skill catalog, skills per agent at levels 1 to 5, skill routing in three modes (ignore, prefer, require), workspace default skills, a language skill (`lang_en`) matched to the customer language | `contact-center.md` |
| Wait queue | When no agent is free but one could be soon, the customer hears their place and an estimate, may press 1 for a callback, and is handed to an agent who becomes free. Longest wait ends in the fallback number or a callback | `contact-center.md` |
| Warm transfer | The agent hears the order number before the customer is connected, for providers that declare support | `contact-center.md` |
| After-call work | Disposition codes, one disposition per call, notes, optional requirement to record a disposition before the next call | `contact-center.md` |
| Screen-pop | Customer, order, earlier calls and notes, open tickets, AI summary, chosen per workspace, never the phone number | `contact-center.md` |
| Supervisor | Live wall (agents, skills, waiting callers, callback queue, 24 hour numbers), callback queue without numbers, queue statistics | `contact-center.md` |
| Quality | Scorecard, reviews (draft, submitted, acknowledged), coaching note, per agent averages, calls not yet reviewed | `contact-center.md` |
| Softphone | A browser calling session is issued when the workspace allows it and the provider offers it. The sandbox issues a session that carries no audio | `contact-center.md` |
| Privacy | Customer export lists notes and dispositions; erasing a customer deletes notes and the free text of dispositions | `contact-center.md` |
| Data | Migration `0008_scale_contact_center`: 9 new tables, row-level security, nothing existing altered | |
| Permissions | `routing.read`, `routing.manage`, `contactcenter.read`, `contactcenter.manage`, `quality.review`, `quality.read.own` | `contact-center.md` |
| Dashboard (English) | Providers tab: routing and failover panel. Agents page: Live wall, Skills, Queue and settings, Dispositions, Quality tabs; My console gains the screen-pop, notes and outcome, quality reviews and browser calling | |

## What is not done in part 1

| Item | Why |
|---|---|
| Browser audio | Needs a provider that offers browser calling. The platform issues sessions and records them; no audio path exists to test against |
| Warm transfer on a real provider | Needs a provider that can speak to the agent before bridging; only the sandbox declares it |
| Queue with live audio hold music | The queue uses say and key collection, which every provider supports. Music needs playback support from the provider |
| Calls pushed to waiting callers the moment an agent is free | The platform looks again every announce interval (10 to 120 seconds), because it can only instruct a provider when the provider calls back |
| Browser check of the new screens | No Chromium here. The screens were rendered in Node against the real API (`tests/integration/dashboard-phase8-render.test.mjs`); layout and colour still need the Playwright run |
| PostgreSQL run of migration 0008 | No network, as in earlier phases |

## Tests added in part 1

| File | Tests |
|---|---|
| `tests/integration/provider-routing.test.mjs` | 9: default order, validation, failover, lowest cost, best health, weighted share, purposes and strict mode, capabilities pause remove audit, advice |
| `tests/integration/contact-center.test.mjs` | 16: skills, skill routing, language skill, wait queue (hand over, callback key, timeout and abandon, off by default), warm transfer, dispositions and notes, required disposition, screen-pop, quality review, softphone, wall and role matrix, privacy, tenant isolation |
| `tests/integration/dashboard-phase8-render.test.mjs` | 2: every new screen renders with real data in Node |

## Part 2: what was built

| Area | Built | Reference |
|---|---|---|
| Connectors | Receiving half: a public address per connector, four ways to prove the sender (HMAC header, platform signed format, shared header, bearer), mapping rules that turn a request into a standard platform event, a request log with replay. Sending half: outbound rules with body templates, retries, a delivery log, a circuit breaker, test send. Starter profiles: custom JSON, WooCommerce, Shopify, CRM, ERP, payment, courier, team chat | `connectors.md` |
| Inbound webhook trigger | Workflow trigger `inbound_webhook` (reserved in Phase 5) is available; a request mapped to an event name starts the workflows that listen for it | `connectors.md` |
| Additional channels | Team chat notices through a connector; staff email as a third copy channel in notification settings | `connectors.md` |
| Privacy | Stored request bodies are masked when shown, access is audited, erasure and retention blank them | `connectors.md` |
| Data | Migration `0009_connectors`: 3 new tables, row-level security, nothing existing altered | |
| Permissions | `connectors.read`, `connectors.manage` | `connectors.md` |
| Dashboard (English) | Integrations, Connectors tab with four sub-tabs; the inbound webhook trigger in the workflow editor; Email in Settings, Notifications | `connectors.md` |
| Name | The product is called EZ Calling AI in every visible place (dashboard, sign-in, emails, API description, authenticator apps, status and developer pages). One constant on each side keeps it consistent | D8-27 |

## What is not done in part 2

See `connectors.md`, Not done: no live run against a real store, CRM, ERP, payment system or courier; no scheduled pull from another system; sending is `POST` only; customer email, Messenger and Telegram are not built; no browser run of the new screens; no PostgreSQL run of migration 0009.
