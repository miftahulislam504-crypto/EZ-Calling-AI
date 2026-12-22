# EZ Calling AI SDK for PHP

Preview release 0.1.0 for API version v1. No dependencies beyond the curl and json extensions. PHP 8.0 or later.

```php
<?php
require 'vendor/autoload.php';

use EzCalling\Client;
use EzCalling\Webhook;

$client = new Client(['apiKey' => getenv('EZ_CALLING_API_KEY'), 'baseUrl' => 'https://your-deployment.example']);

$health = $client->health();

$client->createOrder([
    'order_id' => 'ORD-10001',
    'customer' => ['name' => 'Rahim Uddin', 'phone' => '+8801712345678', 'language' => 'bn'],
    'items' => [['name' => 'Product A', 'quantity' => 2]],
    'total_amount' => 1200, 'currency' => 'BDT',
]);

// Receive a webhook (use the raw body)
$event = Webhook::constructEvent(file_get_contents('php://input'), $_SERVER['HTTP_X_VAP_SIGNATURE'] ?? null, [getenv('EZ_CALLING_WEBHOOK_SECRET')]);
```

What it does for you: bearer authentication, one idempotency key per write reused by every retry, retries with backoff for 429, 500, 502, 503, 504 and dropped connections (Retry-After is honoured), optional request signing (`signingSecret`), typed exceptions with the status, code, field details and correlation id, and webhook verification with a timestamp tolerance and rotation support.

Exceptions: `AuthenticationException` (401), `PermissionException` (403), `PlanLimitException` (402), `NotFoundException` (404), `ConflictException` (409), `ValidationException` (400, 422), `RateLimitException` (429), `ServerException` (5xx), `ConnectionException` (no answer), `SignatureVerificationException`.

This SDK has not been run in this project because no PHP interpreter was available. It is written to the same contract as the Node.js and Python SDKs, whose tests run against the platform. Run your own checks before relying on it.

Full guide: docs/sdk/php.md in the project.
