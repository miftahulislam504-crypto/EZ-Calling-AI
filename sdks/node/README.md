# EZ Calling AI SDK for Node.js

Preview release 0.1.0 for API version v1. No dependencies. Node.js 18 or later.

```js
import { Client, constructWebhookEvent } from '@ez-calling-ai/sdk';

const client = new Client({ apiKey: process.env.EZ_CALLING_API_KEY, baseUrl: 'https://your-deployment.example' });

// Check the connection
const health = await client.integrations.health();

// Send an order. The same call repeated is safe: it carries one idempotency key.
await client.orders.create({
  order_id: 'ORD-10001',
  customer: { name: 'Rahim Uddin', phone: '+8801712345678', language: 'bn' },
  items: [{ name: 'Product A', quantity: 2 }],
  total_amount: 1200, currency: 'BDT',
});

// Receive a webhook (use the raw body, not a parsed object)
const event = constructWebhookEvent({ payload: rawBody, header: req.headers['x-vap-signature'], secret: process.env.EZ_CALLING_WEBHOOK_SECRET });
```

What it does for you: bearer authentication, one idempotency key per write reused by every retry, retries with backoff for 429, 500, 502, 503, 504 and dropped connections (Retry-After is honoured), optional request signing (`signingSecret`), typed errors with the status, code, field details and correlation id, and webhook verification with a timestamp tolerance and rotation support.

Errors: `AuthenticationError` (401), `PermissionError` (403), `PlanLimitError` (402), `NotFoundError` (404), `ConflictError` (409), `ValidationError` (400, 422), `RateLimitError` (429), `ServerError` (5xx), `ConnectionError` (no answer), `SignatureVerificationError`.

Full guide: docs/sdk/node.md in the project.
