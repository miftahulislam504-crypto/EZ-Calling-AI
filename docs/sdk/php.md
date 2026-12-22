# PHP SDK

Package `ez-calling-ai/sdk`, version 0.1.0, for API version v1. Preview release. Needs PHP 8.0 or later with the curl and json extensions.

See `docs/sdk/README.md` for what the SDKs do, the retry rules and what is not done.

## Install

```
composer require ez-calling-ai/sdk   # from the sdks/php folder, as a path repository
```

PHP 8.0 or later with the curl and json extensions. **Not run in this project** (no PHP interpreter was available); see the README of the SDKs.

## Use

```php
<?php
require 'vendor/autoload.php';

use EzCalling\Client;
use EzCalling\ValidationException;
use EzCalling\Webhook;

$client = new Client(['apiKey' => getenv('EZ_CALLING_API_KEY'), 'baseUrl' => 'https://your-deployment.example', 'signingSecret' => getenv('EZ_CALLING_SIGNING_SECRET')]);

$health = $client->health();

try {
    $r = $client->createOrder(['order_id' => 'ORD-10001', 'customer' => ['name' => 'Rahim Uddin', 'phone' => '+8801712345678', 'language' => 'bn'], 'items' => [['name' => 'Product A', 'quantity' => 2]], 'total_amount' => 1200, 'currency' => 'BDT']);
} catch (ValidationException $e) {
    var_dump($e->getDetails(), $e->getCorrelationId());
}

$client->updateOrder('ORD-10001', ['total_amount' => 1500]);
$client->cancelOrder('ORD-10001', 'Customer asked', 'requested');
$client->getOrder('ORD-10001');
$client->sendEvent('order.updated', ['order_id' => 'ORD-10001', 'status' => 'processing']);
```

## Webhooks

```php
$event = Webhook::constructEvent(file_get_contents('php://input'), $_SERVER['HTTP_X_VAP_SIGNATURE'] ?? null, [$newSecret, $oldSecret], 300);
```

Options `transport`, `sleep`, `now` and `onRetry` can be replaced for testing. A `transport` is a function that takes the method, URL, headers, body and timeout and returns the status, the headers and the body.
