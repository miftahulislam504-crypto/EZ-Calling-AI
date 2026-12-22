// Code shown on the Developer tab and in docs/integration-guide.md. tests/unit/integration-snippets.test.mjs runs the Node and Python
// verification snippets against real signatures, so what is documented is what works.

export const VERIFY_NODE = `import crypto from 'node:crypto';

// rawBody: the exact request body as a string (do not parse and re-serialise it)
// header:  the value of the x-vap-signature header
// secrets: the signing secret of the endpoint; pass two while you are rotating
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
    const expected = crypto.createHmac('sha256', secret).update(\`\${timestamp}.\${rawBody}\`).digest();
    return signatures.some((s) => {
      const given = Buffer.from(s, 'hex');
      return given.length === expected.length && crypto.timingSafeEqual(given, expected);
    });
  });
}`;

export const VERIFY_PYTHON = `import hmac
import hashlib
import time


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
    return False`;

export const VERIFY_PHP = `<?php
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

// Use it with the raw body, not with json_decode() output:
$raw = file_get_contents('php://input');
if (!verify_webhook($raw, $_SERVER['HTTP_X_VAP_SIGNATURE'] ?? null, [getenv('VAP_WEBHOOK_SECRET')])) {
    http_response_code(400);
    exit('invalid signature');
}`;

export const SEND_ORDER_CURL = `curl -X POST https://YOUR-HOST/api/v1/orders \\
  -H "Authorization: Bearer vap_test_xxxxxxxx_..." \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-10001-created" \\
  -d '{
    "order_id": "ORD-10001",
    "customer": { "name": "Customer Name", "phone": "+8801712345678", "language": "bn" },
    "items": [{ "name": "Product A", "quantity": 2 }],
    "total_amount": 1200,
    "currency": "BDT"
  }'`;

export const SIGN_REQUEST_NODE = `import crypto from 'node:crypto';

// Only needed when the website is set to "Require signed requests".
// SIGNING_SECRET is the website signing secret shown once when the website was registered.
const body = JSON.stringify(event);
const timestamp = Math.floor(Date.now() / 1000);
const signature = crypto.createHmac('sha256', SIGNING_SECRET).update(\`\${timestamp}.\${body}\`).digest('hex');

await fetch('https://YOUR-HOST/api/v1/events', {
  method: 'POST',
  headers: {
    authorization: \`Bearer \${API_KEY}\`,
    'content-type': 'application/json',
    'x-vap-signature': \`t=\${timestamp},v1=\${signature}\`,
  },
  body, // send exactly the string that was signed
});`;

// Phase 8 part 4: using the SDKs (sdks/node, sdks/python, sdks/php in the project)
export const SDK_NODE = `import { Client, constructWebhookEvent } from '@ez-calling-ai/sdk';

const client = new Client({ apiKey: process.env.EZ_CALLING_API_KEY, baseUrl: 'https://your-deployment.example' });

await client.orders.create({
  order_id: 'ORD-10001',
  customer: { name: 'Rahim Uddin', phone: '+8801712345678', language: 'bn' },
  items: [{ name: 'Product A', quantity: 2 }],
  total_amount: 1200, currency: 'BDT',
});

// in your webhook handler, with the raw body:
const event = constructWebhookEvent({ payload: rawBody, header: req.headers['x-vap-signature'], secret: process.env.EZ_CALLING_WEBHOOK_SECRET });`;
export const SDK_PYTHON = `import os
from ez_calling_ai import Client, construct_webhook_event

client = Client(api_key=os.environ["EZ_CALLING_API_KEY"], base_url="https://your-deployment.example")

client.orders.create({
    "order_id": "ORD-10001",
    "customer": {"name": "Rahim Uddin", "phone": "+8801712345678", "language": "bn"},
    "items": [{"name": "Product A", "quantity": 2}],
    "total_amount": 1200, "currency": "BDT",
})

# in your webhook handler, with the raw body bytes:
event = construct_webhook_event(raw_body, request.headers["x-vap-signature"], secret=os.environ["EZ_CALLING_WEBHOOK_SECRET"])`;
export const SDK_PHP = `<?php
require 'vendor/autoload.php';

use EzCalling\\Client;
use EzCalling\\Webhook;

$client = new Client(['apiKey' => getenv('EZ_CALLING_API_KEY'), 'baseUrl' => 'https://your-deployment.example']);

$client->createOrder([
    'order_id' => 'ORD-10001',
    'customer' => ['name' => 'Rahim Uddin', 'phone' => '+8801712345678', 'language' => 'bn'],
    'items' => [['name' => 'Product A', 'quantity' => 2]],
    'total_amount' => 1200, 'currency' => 'BDT',
]);

// in your webhook handler, with the raw body:
$event = Webhook::constructEvent(file_get_contents('php://input'), $_SERVER['HTTP_X_VAP_SIGNATURE'] ?? null, [getenv('EZ_CALLING_WEBHOOK_SECRET')]);`;
