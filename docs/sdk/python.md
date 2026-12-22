# Python SDK

Package `ez-calling-ai`, version 0.1.0, for API version v1. Preview release. Needs Python 3.9 or later.

See `docs/sdk/README.md` for what the SDKs do, the retry rules and what is not done.

## Install

```
pip install ./sdks/python
```

Python 3.9 or later. Standard library only (`urllib`).

## Use

```python
import os
from ez_calling_ai import Client, ValidationError, construct_webhook_event

client = Client(api_key=os.environ["EZ_CALLING_API_KEY"], base_url="https://your-deployment.example",
                signing_secret=os.environ.get("EZ_CALLING_SIGNING_SECRET"), timeout=10, max_retries=3)

health = client.integrations.health()

try:
    r = client.orders.create({"order_id": "ORD-10001", "customer": {"name": "Rahim Uddin", "phone": "+8801712345678", "language": "bn"},
                              "items": [{"name": "Product A", "quantity": 2}], "total_amount": 1200, "currency": "BDT"})
    print(r["duplicate"])
except ValidationError as e:
    print(e.details, e.correlation_id)

client.orders.update("ORD-10001", {"total_amount": 1500})
client.orders.cancel("ORD-10001", reason="Customer asked", mode="requested")
client.orders.get("ORD-10001")
client.events.send("order.updated", {"order_id": "ORD-10001", "status": "processing"})
```

## Webhooks

```python
event = construct_webhook_event(raw_body, request.headers["x-vap-signature"], secrets=[new_secret, old_secret], tolerance_seconds=300)
```

The client is synchronous. `sleep`, `rng`, `now` and `on_retry` can be replaced. The exceptions `PermissionError` and `ConnectionError` of the package have the same names as Python built-ins: import them by name or use `ez_calling_ai.PermissionError`.
