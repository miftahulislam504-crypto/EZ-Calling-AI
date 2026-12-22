# Phase 8: Scale and ecosystem

Plan section 20, Phase 8. Phase 8 is large, so it is built in parts. Each part ends with the full test suite green and a project zip.

Exit criterion of the plan: the platform supports a growing number of tenants and use cases with controlled operating cost.

## Parts

| Part | Plan items | State |
|---|---|---|
| 1 | Multi-provider routing and failover (6.3), advanced agent console and contact center (4.8), provider cost comparison and route advice (13.2, 13.3) | Built and tested against the sandbox. This document. |
| 2 | CRM and ERP connectors, inbound webhook trigger, additional channels (4.2, 4.5); the product renamed EZ Calling AI | Built and tested against the sandbox and a local receiver. `connectors.md` |
| 3 | Advanced analytics and optimization: funnel, outcomes by product, contact time, segments, agent metrics, ROI, best time to call, retry timing, script A/B tests, anomaly detection, forecasting (13.2, 13.3) | Built and tested against the sandbox and synthetic history. `analytics.md` |
| 4 | Workflow marketplace and templates, public API SDKs, regional language support (20) | Built and tested against the sandbox and a local stub. `marketplace.md`, `languages.md`, `docs/sdk/README.md` |
| 5 | High availability and scale: load and resilience at scale, shared queue and cache, final documentation, version 0.8.0 | Built and tested in simulation. `high-availability-and-scale.md` |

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

## Part 3: what was built

| Area | Built | Reference |
|---|---|---|
| Business intelligence (13.2) | Order confirmation funnel, outcomes by product and by workspace-defined product group, weekday by hour contact time, saved segment performance, retry effectiveness, agent resolution metrics, return on calling where revenue data is trustworthy, workflow comparison with a significance test | `analytics.md` |
| Optimization (13.3) | Best-time and retry-wait advice that respects the contact policy, attempt-yield advice, voice script experiments with a fixed horizon and a safety stop, anomaly detection for failure, answer, cost and spend, seven-day volume, capacity and budget forecast | `analytics.md` |
| Package | `analytics-kit` (pure): Wilson interval, two-proportion test, sample size, best windows, retry gap advice, attempt yield, rate and value anomaly tests, volume forecast, capacity check | `analytics.md` |
| Data | Migration `0010_insights`: 5 new tables, row-level security, nothing existing altered | |
| Permissions | `insights.manage` (reading uses `analytics.read`; agent metrics use `contactcenter.read`) | `analytics.md` |
| Hooks in earlier modules | Executor: one line to let a running experiment choose the wording of a call. Workflows service: one read-only pass-through (`segmentMatches`). App wiring and the periodic scan | |
| Dashboard (English) | Analytics, Insights tab with thirteen sub-tabs: Overview, Funnel, Products, Contact time, Segments, Retries, Agents, Return, Advice, Experiments, Anomalies, Forecast, Setup | `analytics.md` |

## What is not done in part 3

See `analytics.md`, Not done: thresholds are defaults proven on the sandbox and synthetic history, not tuned on real traffic; there is no holdout group, so return is attributed value, not extra revenue; retry waits are compared, not experimented; experiments cover the fixed script only; no browser run; no PostgreSQL run of migration 0010.

## Tests added in part 3

| File | Tests |
|---|---|
| `tests/unit/analytics-kit.test.mjs` | 13: intervals, significance, sample size, best windows never inside a forbidden hour, retry gap and minimum gap, attempt yield, rate and value anomalies, sensitivity, forecast, capacity |
| `tests/integration/insights-reports.test.mjs` | 6: funnel, products and groups, retries, return and its reliability checks, segments and erased customers, contact time and own windows, permissions and workspace isolation, agent report |
| `tests/integration/insights-experiments.test.mjs` | 7: stable version per call, split, pause, no early winner, publishing is separate, no clear difference, lopsided split, safety stop, failure inside experiments never stops a call, cleanup, permissions |
| `tests/integration/insights-anomalies.test.mjs` | 7: open once, notice once, close after two clean scans, thin data and thin history stay quiet, sensitivity, cost and spend, answer-rate drop, scan switch, permissions |
| `tests/integration/insights-optimization.test.mjs` | 7: best time and the quiet hour, thin data, retry gap and minimum gap, forecast with booked floor and capacity and budget warnings, empty workspace, workflow comparison, agent resolution |
| `tests/integration/dashboard-insights-render.test.mjs` | 3: every tab draws with real data and actions work, read-only role, empty states |

## Part 4: what was built

| Area | Built | Reference |
|---|---|---|
| Workflow marketplace | Listings of workflows and Voice Studio script packs; 14 official listings (the 11 templates plus 3); sharing with a private-data scan and removal of workspace settings; public listings reviewed by the platform team, unlisted ones by share key; versions, updates installed next to the old copy, reviews, reports, moderation | `marketplace.md` |
| Template library | Installing always creates a draft; settings the publisher allows (for example minutes to wait) can be changed while installing; the wording of English and the regional varieties comes with the Order confirmation listing | `marketplace.md` |
| Regional language support | A catalogue of five languages (Bangla, English, Sylheti, Chittagonian, Rangpuri); per-workspace languages, default and follow-the-customer setting; built-in prompt packs; a named review before live use; English number words; platform lines; translations inside workflow boxes; AI assistant stays Bangla only | `languages.md`, `language-review.md` |
| Public API SDKs | Node.js, Python and PHP clients for the integration API with idempotency, retries, typed errors, request signing and webhook verification; public catalogue at \`GET /public/sdks\`; developer portal section | `docs/sdk/README.md` |
| Packages | \`language-kit\` and \`marketplace-kit\` (pure) | |
| Data | Migration \`0011_marketplace_languages\`: 7 new tables, nothing existing altered | |
| Permissions | \`marketplace.publish\`, \`languages.manage\`, \`platform.marketplace.manage\` | |
| Hooks in earlier modules | Voice Studio (prompts per language, spoken values, speech code), call executor (language of the call), call flow (translations, platform lines, AI only in Bangla), workflow engine (translations validated and passed through), workflows service (create from a shared definition), event schema (language codes), skill routing (regional codes), app wiring | |
| Dashboard (English) | Workflows, Marketplace tab (Browse, Installed, My listings, detail, install, share, review, report); Voice Studio, Languages tab and a language picker on Prompts; "Other languages" in the workflow editor; Platform, Marketplace tab; developer portal SDK section | |

## What is not done in part 4

| Item | Why |
|---|---|
| A voice and speech recognition for the regional varieties | No provider offers them; they are read by the standard Bangla voice |
| Native review of any wording | Needs native speakers. `language-review.md` is the sheet to give them |
| Paid listings | Needs a payment arrangement and terms (D8-41) |
| A run of the PHP SDK | No PHP interpreter here |
| Registry publishing of the SDKs | The owner has not chosen package names and registries (D8-60) |
| Browser run of the new screens; PostgreSQL run of migration 0011 | No Chromium, no network (rendered in Node against the real API) |

## Tests added in part 4

| File | Tests |
|---|---|
| `tests/unit/language-kit.test.mjs` | 9: English number words, order numbers, amounts, items, packs have the slots and variables of the Bangla script, catalogue and fallback, language resolution and the live gate, platform lines, translations, coverage |
| `tests/unit/marketplace-kit.test.mjs` | 7: private data scan (with a card check digit), portable workflows, settings, differences, ratings, words and tags |
| `tests/integration/languages.test.mjs` | 11: defaults, turning on, the review gate, the default language, permissions, isolation, a call in English, a call in a regional variety, workflow translations and coverage, translation validation |
| `tests/integration/marketplace-browse-install.test.mjs` | 8: seeding, new versions of templates, browse and filters, detail, install, refused settings, requirements, updates |
| `tests/integration/marketplace-publish-review.test.mjs` | 12: sharing and approval, rejection, private data, removed settings, unlisted, versions, immutability, delisting, reviews, reports, script packs, limits |
| `tests/integration/marketplace-security.test.mjs` | 4: every route against every role, platform routes, isolation between workspaces, SDK catalogue |
| `tests/integration/sdk-node.test.mjs`, `sdk-python-php.test.mjs` | 12 and 5: the SDKs against the real API and a stub |
| `tests/integration/dashboard-marketplace-render.test.mjs` | 8: the new screens render with real data and actions work |
| `tests/contract/language-docs.test.mjs` | 2: the review sheet and the documents match the code |
| `tests/e2e/marketplace.test.mjs` | 1 browser test, skipped here (no Playwright) |

## Part 5: what was built

High availability, scale, final documentation and version 0.8.0. Details, failure behaviour and settings: `high-availability-and-scale.md`.

- `packages/coordination`: shared counters, lockouts, leases, cache and presence; memory and Redis drivers; fallback when Redis is down.
- Instance heartbeat, drain before shutdown, load shedding (`OVERLOADED`), one-at-a-time seeding at start, stricter configuration rules for several instances.
- `GET /admin/cluster` with permission `platform.cluster.read`, and the Platform, Cluster tab (English).
- `packages/scale-kit` and `npm run scale:plan`.
- Alert rules, a HAProxy example, release notes and the go-live checklist in `docs/release/`.

## What is not done in part 5

The list under "Not proven" in `high-availability-and-scale.md`. The most important: the PostgreSQL store is not built, so several instances are proven only in simulation.

## Tests added in part 5

Coordination contract for both drivers, cluster behaviour, calls across instances, configuration rules, sizing tool, Cluster screen render and a three-instance load scenario.

