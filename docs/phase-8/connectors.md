# Connectors, the inbound webhook trigger and extra channels (Phase 8, part 2)

Plan references: 4.2 (CRM, ERP, payment and shipping connectors), 4.5 (inbound webhook from an external system as a workflow trigger), 20 Phase 8 (CRM and ERP connectors, additional channels), traceability rows FT-022 and FT-031.

## What a connector is

A connector is one connected system: a store, a CRM, an ERP, a payment system, a courier, or a team chat tool. It has two halves, and either can be switched off (`direction`: receives and sends, receives only, sends only).

| Half | What it does |
|---|---|
| Receiving | A public address (`POST /api/v1/connector-inbound/:connectorId`) the other system calls. The request is checked (signature or secret), matched to a rule, mapped to the data of one standard platform event, and handed to the events service. From there everything behaves exactly as for the events API: strict schemas, idempotency, the order lifecycle, the outbox, workflows. |
| Sending | Outbound rules choose platform events (`order.confirmed`, `call.failed`, ...) and fill in a JSON body. The platform sends it to the other system with retries, a delivery log and a circuit breaker. |

Starter profiles (`GET .../connector-catalog`): custom JSON system, WooCommerce, Shopify, CRM, ERP, payment system, courier or shipping system, team chat notices. Each profile fills in the authentication, the rules and a sample request. **Only the profiles marked verified were not copied from a vendor's documentation.** WooCommerce and Shopify are marked "Unverified starter": their field names follow public webhook documentation as understood when this was written and have not been run against a live store (D8-20).

## Receiving

1. **Find** the connector. An archived or unknown id answers 404. A connector that only sends answers 409. A disabled connected system or a paused connector answers 503 with `retry-after: 300`, so a sender that retries loses nothing.
2. **Check who sent it.** Four schemes, all constant time, tried against the current secret and, during rotation, the previous one:
   - `hmac_sha256`: HMAC SHA-256 of the raw body in a header the other system chooses, hex or base64, optional prefix (WooCommerce, Shopify and many others).
   - `platform_signature`: the platform's own signed format with a timestamp and a 5 minute replay window (plan 11.3).
   - `shared_header`: a secret value in a header.
   - `bearer`: a secret as an Authorization bearer token.
   A failed check answers 401 and is logged as `rejected` without storing the body (at most 200 such rows per connector per hour are stored).
3. **Pick a rule.** Rules are tried in order. A rule has an optional condition (a header or a body field that equals, is one of, contains, or exists), the event it produces, an event name, and a field list. No match: 200 `ignored`, so the sender does not disable its webhook.
4. **Map the fields.** Each field has a target (`to`, dotted, at most 4 deep) and one source: `from` (a path, `a.b[0].c`, `[*]` reads a list), `join` (several paths joined), `coalesce` (the first that has a value), `header`, `value` (a fixed value) or `each` (a list with inner fields). Optional: `transform` (`string`, `number`, `integer`, `boolean`, `lower`, `upper`, `trim`, `digits`, `datetime`, `minor_to_major`, `major_to_minor`), `map` (translate values), `default`, `required`. Numbers accept thousands separators and Bangla digits. A date without a zone is read as UTC. Paths cannot reach `__proto__`, `constructor` or `prototype`.
5. **Validate** the result against the real schema of the event type. A request that cannot be mapped answers 422 with every problem and is logged as `invalid`; nothing is created.
6. **Create the event.** The idempotency key is built from the delivery id the other system gives (a header or a body field), or from a hash of the body. A repeat answers 200 `duplicate` with `idempotent-replayed: true`. An event that cannot be applied yet (for example a shipment for an order not received yet) answers 409 `retryable`, like the events API.
7. **Log it.** Every request has one row with its result, reason, rule, event name and (except rejected ones) the body, so a request can be replayed after the rules are fixed. A replay of a request that already worked is recognised and changes nothing.

Non-JSON requests (for example the form-encoded ping some stores send when a webhook is saved) are checked for a signature like any other request, acknowledged and not stored.

### Orders from several systems

Orders are unique per workspace and source (plan 10.1), and a connector is attached to a website record (its "connected system"). To let an ERP, courier or payment system update orders created by a store, attach it to the same connected system when creating it (`websiteId`). Without that, its events are about orders the store connector never created and fail as retryable. The order lifecycle still rules: an order nobody confirmed does not jump to processing because a connected system says so.

### Generic events

A rule can produce `connector.event`, a type with no fixed schema (JSON object up to 16 KB). It exists for workflows: its payload carries the connector, event name and rule, and a workflow with the **inbound webhook trigger** starts on it.

## The inbound webhook trigger

Workflow trigger `inbound_webhook` (reserved since Phase 5, available now): config `eventName` (required), `connectorId` (optional; empty means any connector) and the usual start filter. It starts when a connector request is mapped to that event name. A workflow that listens for a standard event with the `api_event` trigger also runs when a connector maps a request to that event, so both routes work. The editor lists connectors and their event names (`GET .../connector-options`, needs only `workflows.read`).

## Sending

An outbound rule has events (or `*`), an optional condition on the event data, and a body template. Placeholders: `{{event.id}}`, `{{event.type}}`, `{{event.created_at}}`, `{{event.environment}}`, `{{data.<field>}}`. A string that is exactly one placeholder keeps its type (a number stays a number); inside longer text it is filled in as text. Any other root is refused when saving.

- **Request:** `POST` with JSON, `idempotency-key` (the delivery id, stable across retries), the platform signature headers (the connector's secret), and the destination login: none, bearer, a header of your choice, or basic. The credential is sealed at rest and never shown again.
- **Destination checks:** the same URL guard as webhook endpoints (no private addresses outside local testing, https required in production).
- **Retries:** exponential backoff up to the same maximum as webhook deliveries; 410 and other failures count; after the maximum the delivery is `dead` and a person can send it again (audited).
- **Circuit breaker:** after the same number of consecutive failures as webhook endpoints, sending to that connector waits until the circuit closes; waiting deliveries go out afterwards.
- **No second copy of customer data:** a delivery row keeps the event reference, status, code and a short answer excerpt, not the body. Each attempt fills the body in again from the stored event.
- **Test send:** sends one sample event through the rules and reports the answer. A test is never retried, does not count toward the circuit breaker, and works while sending is switched off.
- Pausing a connector stops new deliveries; waiting ones run on resume. Archiving cancels waiting deliveries.

## Additional channels

| Channel | What was built |
|---|---|
| Team chat | Connector category `chat` with the "Team chat notices" profile: a short text notice to any chat tool that accepts a JSON `{"text": "..."}` request, when a call fails, a customer asks to cancel, or asks for an agent. |
| Staff email | A third copy channel next to SMS and WhatsApp in the notification settings: up to 5 addresses chosen by staff, sent through the mail service for notices at or above the chosen severity. Subject `EZ Calling AI: <title>`. Only the sandbox mail adapter exists, so nothing is delivered until a real one is registered (the settings page says so). |
| Customer email, Messenger, Telegram | Not built. Customers have no email address in the platform (a data minimisation choice of Phase 2), and the other channels need accounts and templates that only you can obtain (D8-24). |

## Privacy

- Stored request bodies are personal data. They are shown masked, every view is audited as access to personal data, erasing a customer blanks every stored body that mentions their number, and the retention policy blanks bodies older than the event payload period (the retention preview and summary gain `connectorPayloads`). Log lines stay.
- Credentials are sealed with the secret box and never returned. Credential headers are never stored with a request.

## Data

Migration `0009_connectors`: three new tables in all three definitions (`connectors`, `connector_requests`, `connector_deliveries`), row-level security, nothing existing altered. Roles: `connectors.read` (owner, admin, developer, campaign manager), `connectors.manage` (owner, admin, developer).

## Dashboard (English)

Integrations, Connectors tab: summary tiles, connector cards, a create dialog with starter profiles, and per connector: Receiving (address with copy, authentication, secret hint, rotate with a grace period, rules in readable form with a rule editor, "Try a request" against the saved rules), Sending (destination, login, rules, test send), Requests received (filter, search, masked details, replay) and Deliveries sent (retry). The workflow editor gains the inbound webhook trigger. Settings, Notifications gains the Email section.

## Not done

| Item | Why |
|---|---|
| A live run against a real store, CRM, ERP, payment system or courier | No accounts or network here. The framework is tested with signed requests and a local receiver; named vendor profiles beyond the two stores are generic on purpose |
| Pulling data from another system on a schedule | Every system covered so far can send a webhook. A pull connector needs vendor credentials to test |
| `PUT` and `PATCH` to the other system | Sending is `POST` (D8-22) |
| Visual field mapper | The rule editor is a form plus a JSON field list; the "Try a request" panel shows the result of every change |
| Browser run of the new screens | No Chromium here; rendered in Node (`dashboard-connectors-render.test.mjs`) |
| PostgreSQL run of migration 0009 | No network, as in earlier phases |

## Tests added

| File | Tests |
|---|---|
| `tests/unit/connector-kit.test.mjs` | Paths, transforms, mapping, conditions, signatures, templates, validation, starter profiles |
| `tests/integration/connectors-inbound.test.mjs` | 9: catalog and samples, signed order, refused requests, every scheme, rotation, invalid then replay, ignored and ping and pause and archive, ERP and lifecycle, bad rules |
| `tests/integration/connectors-outbound.test.mjs` | 8: send and log, filters, retry, dead and send again, circuit breaker, test send, pause and archive and chat notice, removed rule |
| `tests/integration/connectors-workflows.test.mjs` | 3: inbound webhook trigger, standard event, editor options |
| `tests/integration/connectors-security.test.mjs` | 4: roles, tenant isolation, masking and secrets, erasure and retention |
| `tests/integration/notifications-email.test.mjs` | 1: email copy channel |
| `tests/integration/dashboard-connectors-render.test.mjs` | 2: the tab and its sub-tabs draw with real data, read-only role |
| `tests/contract/brand.test.mjs` | 3: the product name |
