# EZ Calling AI SDK for Python

Preview release 0.1.0 for API version v1. No dependencies. Python 3.9 or later.

```python
import os
from ez_calling_ai import Client, construct_webhook_event

client = Client(api_key=os.environ["EZ_CALLING_API_KEY"], base_url="https://your-deployment.example")

health = client.integrations.health()

client.orders.create({
    "order_id": "ORD-10001",
    "customer": {"name": "Rahim Uddin", "phone": "+8801712345678", "language": "bn"},
    "items": [{"name": "Product A", "quantity": 2}],
    "total_amount": 1200, "currency": "BDT",
})

# Receive a webhook (use the raw body bytes)
event = construct_webhook_event(raw_body, request.headers["x-vap-signature"], secret=os.environ["EZ_CALLING_WEBHOOK_SECRET"])
```

What it does for you: bearer authentication, one idempotency key per write reused by every retry, retries with backoff for 429, 500, 502, 503, 504 and dropped connections (Retry-After is honoured), optional request signing (`signing_secret`), typed errors with the status, code, field details and correlation id, and webhook verification with a timestamp tolerance and rotation support.

Errors: `AuthenticationError` (401), `PermissionError` (403), `PlanLimitError` (402), `NotFoundError` (404), `ConflictError` (409), `ValidationError` (400, 422), `RateLimitError` (429), `ServerError` (5xx), `ConnectionError` (no answer), `SignatureVerificationError`. The names `PermissionError` and `ConnectionError` shadow the Python built-ins only when you import them by name.

Full guide: docs/sdk/python.md in the project.
