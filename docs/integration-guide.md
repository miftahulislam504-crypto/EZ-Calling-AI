# Integration Guide

For the developer who connects a website, app or backend to EZ Calling AI. Plan references: sections 4.2, 4.3, 11. Everything below is implemented and tested; the code in this guide is the code the tests run (`tests/unit/integration-snippets.test.mjs`). The reference receiver in `infrastructure/scripts/phase2/webhook-receiver.mjs` is the receiver the delivery tests use.

## How it fits together

```text
Your website  --(API key, https)-->  POST /api/v1/orders, /events      EZ Calling AI
Your website  <--(signed webhook)--   order.confirmed, call.completed  EZ Calling AI
```

You send events about what happens in your business. The platform decides whether and when to call a customer, and tells you what happened with signed webhooks. Your system stays the owner of its own orders: the platform never cancels or changes an order on its own.

## 1. Get credentials (dashboard, Integrations)

1. **Register a website.** A signing secret is shown once. It is only used if you turn on "Require signed requests".
2. **Issue an API key** for the environment you are working in. The key is shown once and looks like `vap_test_ab12cd34_...`.
3. **Add a webhook endpoint** (https address on your server). Its signing secret is shown once.

| Environment | Key prefix | What it does |
|---|---|---|
| Test | `vap_test_` | Sandbox. Orders, events and webhooks are fully separate from live. A test key never places a real call. |
| Live | `vap_live_` | Real traffic. |

A key belongs to one workspace, one website and one environment. Give it only the scopes it needs:

| Scope | Allows |
|---|---|
| `events:write` | `POST /api/v1/events` |
| `orders:write` | `POST /orders`, `PATCH /orders/{id}`, `POST /orders/{id}/cancel` |
| `orders:read` | `GET /orders/{id}` |
| `health:read` | `GET /integrations/health` |

Keep keys on your server. Browser requests from other sites are refused (`CSRF_FAILED`).

## 2. Check the connection

```bash
curl https://YOUR-HOST/api/v1/integrations/health -H "Authorization: Bearer $VAP_KEY"
```

The answer names the workspace, website, environment, the key's scopes and its rate limit.

## 3. Send an order

```bash
curl -X POST https://YOUR-HOST/api/v1/orders \
  -H "Authorization: Bearer $VAP_KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-10001-created" \
  -d '{
    "order_id": "ORD-10001",
    "customer": { "name": "Customer Name", "phone": "+8801712345678", "language": "bn" },
    "items": [{ "name": "Product A", "quantity": 2 }],
    "total_amount": 1200,
    "currency": "BDT"
  }'
```

| Call | Meaning | Success |
|---|---|---|
| `POST /orders` | Create the order, or sync it if it exists (full data) | 201 new, 200 existing |
| `PATCH /orders/{id}` | Change fields; only the fields you send change | 200; 404 if the order is unknown |
| `POST /orders/{id}/cancel` | `{"mode":"cancelled"}` (default) cancels. `{"mode":"requested"}` records that the customer asked to cancel | 200 |
| `GET /orders/{id}` | Read the order and its state (phone masked) | 200 |

Phone numbers are normalised to E.164 (`01712345678` becomes `+8801712345678`). An invalid number does not reject the order; it is stored as `phoneStatus: "invalid"` so you can fix it, and no call is attempted for it.

Send only what a call needs. The schemas are strict: a field that is not part of the contract (an address, an email) is refused with 422, which keeps personal data to a minimum.

## 4. Send other events

`POST /api/v1/events` takes the standard envelope:

```json
{
  "event_id": "evt_10001",
  "event_type": "order.created",
  "occurred_at": "2026-11-22T10:00:00Z",
  "schema_version": "1.0",
  "correlation_id": "optional-trace-id",
  "external_entity_id": "optional, defaults to data.order_id",
  "data": { "order_id": "ORD-10001", "...": "..." }
}
```

| Event type | Effect |
|---|---|
| `order.created`, `order.updated` | Create or update the order mirror |
| `order.processing`, `shipment.shipped`, `order.delivered` | Lifecycle change reported by the website |
| `order.cancelled` | The order is cancelled (completed cancellation) |
| `order.cancellation_requested` | The customer asked; the order is **not** cancelled |
| `shipment.out_for_delivery` | Stored; updates the website status only |
| `payment.due`, `payment.received`, `appointment.upcoming`, `booking.created`, `service.completed`, `checkout.abandoned`, `callback.requested` | Accepted and stored for the workflows of later phases; `data` is any JSON object up to 16 KB |

Rules the server applies, in this order:

1. **Authentication**: bearer key, scope, workspace not suspended, website active. Every credential problem answers the same 401, so a caller learns nothing about which keys exist.
2. **Signature** (only if the website requires it, see section 7).
3. **Validation**: envelope, then the payload of that event type. `occurred_at` may be at most 10 minutes ahead of the server clock. Invalid events are recorded in the event log as `rejected` and answered with 422 and field paths.
4. **Idempotency**: see section 5.
5. **Processing**: order events update the order mirror in the same transaction as the event record.

Out-of-order delivery is handled. An `order.updated` with the complete order creates it if it is unknown. An update for an unknown order with partial data answers a retryable 409 (`details.reason = "order_not_found"`); send `order.created`, then retry the same request and it is processed. An update older than the data already applied is recorded and ignored (`transition.reason = "stale"`).

## 5. Retry safely: idempotency

Network calls fail. Send an `Idempotency-Key` header with every write (letters, digits and `. _ : -`, up to 128 characters); for `POST /events` the `event_id` is the key.

| You send | You get |
|---|---|
| The same key and the same content again | The original result, status 200, header `Idempotent-Replayed: true`. Nothing is processed twice |
| The same key with different content | 409, `details.reason = "idempotency_key_reuse"` |
| A new key | A new event |

## 6. Order state: what the platform keeps, and what you keep

An order has two statuses on purpose.

| Field | Owner | Meaning |
|---|---|---|
| `status` | Platform | Lifecycle: PENDING, CONFIRMATION_PENDING, CONFIRMED, CANCELLATION_REQUESTED, CANCELLED, PROCESSING, SHIPPED, DELIVERED |
| `externalStatus` | Your website | The label your system reports (`processing`, `shipped`, ...) |

The platform moves `status` only through allowed transitions (`docs/phase-0/02-order-lifecycle.md`). An event that does not fit the current state is accepted and recorded with `transition.applied = false` and a `reason` (`transition_not_allowed`, `terminal_state`, `already_in_state`, `stale`, `no_state_change`). Your `externalStatus` still updates, so you never lose your own truth, and the platform state never goes somewhere invalid. A customer's cancellation request and an actual cancellation are different events; only `order.cancelled` cancels.

## 7. Optional: signed requests

If the website has "Require signed requests", every write must carry `x-vap-signature: t=<unix seconds>,v1=<hex>` where `v1` is HMAC-SHA256 with the website signing secret over `<t>.<exact body bytes>`. Requests older or newer than 5 minutes are refused, which stops replays. During secret rotation both the old and the new secret are accepted for the grace period you chose.

```js
import crypto from 'node:crypto';
const body = JSON.stringify(event);
const timestamp = Math.floor(Date.now() / 1000);
const signature = crypto.createHmac('sha256', SIGNING_SECRET).update(`${timestamp}.${body}`).digest('hex');
await fetch('https://YOUR-HOST/api/v1/events', {
  method: 'POST',
  headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json', 'x-vap-signature': `t=${timestamp},v1=${signature}` },
  body, // send exactly the string that was signed
});
```

## 8. Receive webhooks

Each event is a POST with a JSON envelope:

```json
{
  "id": "evt_a1b2c3d4e5f6",
  "type": "order.confirmed",
  "schema_version": "1.0",
  "created_at": "2026-11-22T11:01:00.000Z",
  "business_id": "...",
  "environment": "live",
  "test": false,
  "correlation_id": "...",
  "data": { "order_id": "ORD-10001", "confirmed_by": "customer_keypad", "confirmed_at": "2026-11-22T11:01:00Z" }
}
```

Headers: `x-vap-signature`, `x-vap-timestamp`, `x-vap-event-id`, `x-vap-event-type`, `x-vap-delivery-id`, `x-vap-attempt`, `x-vap-environment`.

### Verify the signature

The signature is HMAC-SHA256 over `<timestamp>.<raw body>`. Use the raw body: parsing and re-serialising changes the bytes. Reject timestamps more than 5 minutes old. While a secret is being rotated, two `v1=` values are sent; accept the request if either matches.

**Node.js**

```js
import crypto from 'node:crypto';

export function verifyWebhook(rawBody, header, secrets, toleranceSeconds = 300) {
  let timestamp = null;
  const signatures = [];
  for (const part of String(header ?? '').split(',')) {
    const [key, value] = part.split('=');
    if (key === 't') timestamp = Number(value);
    if (key === 'v1') signatures.push(value);
  }
  if (!timestamp || signatures.length === 0) return false;
  if (Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) return false;
  return secrets.some((secret) => {
    const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
    return signatures.some((s) => {
      const given = Buffer.from(s, 'hex');
      return given.length === expected.length && crypto.timingSafeEqual(given, expected);
    });
  });
}
```

**Python**

```python
import hmac, hashlib, time

def verify_webhook(raw_body: bytes, header: str, secrets, tolerance_seconds: int = 300) -> bool:
    timestamp, signatures = None, []
    for part in (header or "").split(","):
        key, _, value = part.partition("=")
        if key == "t" and value.isdigit():
            timestamp = int(value)
        elif key == "v1":
            signatures.append(value)
    if timestamp is None or not signatures or abs(time.time() - timestamp) > tolerance_seconds:
        return False
    for secret in secrets:
        expected = hmac.new(secret.encode(), str(timestamp).encode() + b"." + raw_body, hashlib.sha256).hexdigest()
        if any(hmac.compare_digest(expected, given) for given in signatures):
            return True
    return False
```

**PHP** (not executed in the build environment; the algorithm is the same as the two above, which are tested)

```php
<?php
function verify_webhook(string $rawBody, ?string $header, array $secrets, int $tolerance = 300): bool {
    $timestamp = null;
    $signatures = [];
    foreach (explode(',', (string) $header) as $part) {
        [$key, $value] = array_pad(explode('=', $part, 2), 2, '');
        if ($key === 't' && ctype_digit($value)) { $timestamp = (int) $value; }
        if ($key === 'v1') { $signatures[] = $value; }
    }
    if ($timestamp === null || !$signatures || abs(time() - $timestamp) > $tolerance) { return false; }
    foreach ($secrets as $secret) {
        $expected = hash_hmac('sha256', $timestamp . '.' . $rawBody, $secret);
        foreach ($signatures as $given) {
            if (hash_equals($expected, $given)) { return true; }
        }
    }
    return false;
}

$raw = file_get_contents('php://input');
if (!verify_webhook($raw, $_SERVER['HTTP_X_VAP_SIGNATURE'] ?? null, [getenv('VAP_WEBHOOK_SECRET')])) {
    http_response_code(400);
    exit('invalid signature');
}
```

### Answer correctly

| Your answer | What happens |
|---|---|
| 2xx within 10 seconds | Delivered |
| Anything else, a timeout or a connection error | Retried: 8 attempts, delays 30 s, 1 min, 2 min, 4 min, 8 min, 16 min, 32 min (about 1 hour in total) |
| 410 Gone | The endpoint is disabled and the delivery is listed under Needs attention |
| Redirect (3xx) | Not followed; counted as a failure |

After the last attempt the delivery is listed under **Needs attention** and can be replayed from the dashboard (Orders and Events, or Integrations, Deliveries). A replay sends the same event with the same event id, so keep a set of handled event ids and ignore repeats. Mark an id as handled only after you processed it successfully. Ordering is not guaranteed between events or retries; use `created_at` and your own state.

If an endpoint keeps failing (10 failures in a row), a safety stop pauses attempts for 5 minutes and then probes again; deliveries wait without using up their retries.

Webhook URLs must be https and public in staging and production. Private, loopback and link-local addresses are refused when you save the endpoint and again at connection time, so a hostname that later resolves to an internal address is also blocked. Local `http` targets are allowed only in local development.

### Test it

Use "Send test" on the Webhooks tab. It sends a signed event (`integration.test`, or a sample of any platform event) and shows the result at once. A test is never retried and does not affect endpoint health.

Run the reference receiver locally:

```bash
WEBHOOK_SIGNING_SECRET=whsec_... PORT=4000 npm run phase2:receiver
```

## 9. Limits and errors

| Item | Limit |
|---|---|
| Request body | 1 MB; event `data` for generic events 16 KB; envelope data 64 KB |
| API key rate | 600 requests per minute by default, configurable per key (10 to 6000). 429 with `Retry-After` |
| Failed key attempts | 30 per minute per address, then 429 |
| Active keys | 20 per environment; 10 webhook endpoints per environment |

Errors use one envelope: `{"error":{"code","message","details","correlationId"}}`. Quote the `correlationId` when you ask for support.

| Status | Code | Typical cause |
|---|---|---|
| 401 | `UNAUTHENTICATED` | Missing, malformed, unknown, revoked or expired key; missing or bad request signature |
| 403 | `FORBIDDEN`, `BUSINESS_SUSPENDED`, `CSRF_FAILED` | Missing scope (`details.requiredScope`), website disabled, workspace suspended, browser cross-site request |
| 404 | `NOT_FOUND` | Unknown order for this website and environment |
| 409 | `CONFLICT` | Idempotency key reused with different content; update before create (`details.retryable`) |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Body is not JSON |
| 422 | `VALIDATION_FAILED` | Invalid content; `details` lists each field path and message |
| 429 | `RATE_LIMITED` | Rate limit; wait `Retry-After` seconds |

## 10. Go-live checklist

- [ ] Keys and signing secrets are in your server's secret store, not in code or browser scripts.
- [ ] Every write sends an `Idempotency-Key`.
- [ ] The webhook handler verifies the signature on the raw body, answers fast, and de-duplicates by event id.
- [ ] You handled a 409 (`order_not_found`), a 429 and a 5xx with retries and backoff.
- [ ] You tested a failure: stop your receiver, send an event, restart it and replay from the dashboard.
- [ ] Customer consent for contact exists on your side. The platform checks contact policy before every call (Phase 3), but consent and its legal basis remain your responsibility; see `docs/security-and-compliance.md`.

## Optional: consent at checkout (Phase 3)

`order.created` and `order.updated` accept an optional `customer.consent` object: `transactional` and `promotional` (true or false), `source` (for example `checkout`), `text_version` and `recorded_at`. If you send `transactional: false`, no confirmation call is made. If you send nothing, placing the order is recorded as the basis for the call. A workspace can require explicit consent in its contact policy.

The call events your webhook receives (`call.scheduled`, `call.started`, `call.completed`, `call.failed`, `agent.requested`, `callback.scheduled`, `workflow.completed`) are produced now; see the samples in Integrations. `call.failed` carries `will_retry` and `next_attempt_at`.

## Connecting a store, CRM, ERP, payment system or courier (Phase 8, part 2)

If the other system cannot be changed to call the events API above, create a **connector** (Integrations, Connectors). The other system sends its own webhook to the connector's address, and mapping rules turn it into the same events the API accepts. Full reference: `docs/phase-8/connectors.md`.

1. Create the connector from a starter profile (WooCommerce, Shopify, CRM, ERP, payment, courier, custom JSON). Copy the inbound secret when it is shown; it is not shown again.
2. In the other system, set the webhook address to `<your API host>/api/v1/connector-inbound/<connector id>` and sign requests the way the connector's authentication says (for WooCommerce and Shopify: use the secret as the webhook secret).
3. Open **Try a request**, paste a real sample from the other system, and fix the rules until the event is built. Starter profiles for WooCommerce and Shopify are unverified: check them with a real delivery before relying on them.
4. To let an ERP, courier or payment system update orders created by your store, create it on the **same connected system** (the Connected system choice in the create dialog).
5. Use the `test` environment first. Switch to `live` by creating the connector in `live`.

What your system should expect back: `202` accepted, `200` already received or ignored (no rule matched, or a non-JSON ping), `401` bad signature or secret, `422` the request could not be mapped (the answer lists every field), `409` an event for an order that is not known yet (send it again later), `503` the connector is paused (retry after the `retry-after` seconds).

To receive results, turn on Sending on the connector, give the address and login, and choose which events go out. Each request has an `idempotency-key` that stays the same across retries; ignore a key you have already handled.

## SDKs

Node.js, Python and PHP clients for everything in this guide that your website calls (events, orders, health, webhook verification) are in `sdks/` with guides in `docs/sdk/`. They add one idempotency key per write, retries with backoff, request signing and typed errors. The catalogue is also shown on the developer portal and at `GET /public/sdks`. The PHP SDK has not been run; test it before relying on it.
