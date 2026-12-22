# Node.js SDK

Package `@ez-calling-ai/sdk`, version 0.1.0, for API version v1. Preview release. Needs Node.js 18 or later.

See `docs/sdk/README.md` for what the SDKs do, the retry rules and what is not done.

## Install

```
npm install ./sdks/node
```

Node.js 18 or later (built-in `fetch`). ES modules.

## Use

```js
import { Client, ValidationError, RateLimitError, constructWebhookEvent } from '@ez-calling-ai/sdk';

const client = new Client({
  apiKey: process.env.EZ_CALLING_API_KEY,
  baseUrl: 'https://your-deployment.example',
  signingSecret: process.env.EZ_CALLING_SIGNING_SECRET, // only if the website requires signed requests
  timeoutMs: 10000, maxRetries: 3,
});

const health = await client.integrations.health();

try {
  const r = await client.orders.create({ order_id: 'ORD-10001', customer: { name: 'Rahim Uddin', phone: '+8801712345678', language: 'bn' }, items: [{ name: 'Product A', quantity: 2 }], total_amount: 1200, currency: 'BDT' });
  console.log(r.duplicate); // true when the same key was seen before
} catch (e) {
  if (e instanceof ValidationError) console.log(e.details, e.correlationId);
  else throw e;
}

await client.orders.update('ORD-10001', { total_amount: 1500 });
await client.orders.cancel('ORD-10001', { reason: 'Customer asked', mode: 'requested' });
const { order } = await client.orders.get('ORD-10001');
await client.events.send({ eventType: 'order.updated', data: { order_id: 'ORD-10001', status: 'processing' } });
```

## Webhooks

```js
const event = constructWebhookEvent({ payload: rawBody, header: req.headers['x-vap-signature'], secrets: [newSecret, oldSecret], toleranceSeconds: 300 });
```

Options: `fetch`, `sleep`, `random`, `now` and `onRetry` can be replaced (used by the tests). Every error carries `status`, `code`, `details`, `correlationId`, `retryAfterSeconds`.
