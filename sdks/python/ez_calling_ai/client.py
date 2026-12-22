from __future__ import annotations

import json
import os
import random
import socket
import time
import urllib.error
import urllib.request
import uuid
from typing import Any, Callable, Dict, Optional
from urllib.parse import quote

from .errors import ConnectionError_, error_for
from .webhooks import build_signature_header

VERSION = "0.1.0"
API_VERSION = "v1"
_RETRY_STATUSES = {429, 500, 502, 503, 504}
_WRITE = {"POST", "PATCH", "PUT", "DELETE"}


def _enc(ref: str) -> str:
    return quote(str(ref), safe="")


class _Orders:
    def __init__(self, client: "Client") -> None:
        self._c = client

    def create(self, order: Dict[str, Any], idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        return self._c.request("POST", "/orders", body=order, idempotency_key=idempotency_key)

    def update(self, ref: str, changes: Dict[str, Any], idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        return self._c.request("PATCH", f"/orders/{_enc(ref)}", body=changes, idempotency_key=idempotency_key)

    def cancel(self, ref: str, reason: Optional[str] = None, mode: Optional[str] = None, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        body: Dict[str, Any] = {}
        if mode:
            body["mode"] = mode
        if reason:
            body["reason"] = reason
        return self._c.request("POST", f"/orders/{_enc(ref)}/cancel", body=body, idempotency_key=idempotency_key)

    def get(self, ref: str) -> Dict[str, Any]:
        return self._c.request("GET", f"/orders/{_enc(ref)}")


class _Events:
    def __init__(self, client: "Client") -> None:
        self._c = client

    def send(self, event_type: str, data: Dict[str, Any], event_id: Optional[str] = None, occurred_at: Optional[str] = None,
             schema_version: str = "1.0", correlation_id: Optional[str] = None) -> Dict[str, Any]:
        """The event id doubles as the idempotency key."""
        eid = event_id or f"evt_{uuid.uuid4().hex}"
        stamp = occurred_at or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(self._c._now()))
        body: Dict[str, Any] = {"event_id": eid, "event_type": event_type, "schema_version": schema_version, "occurred_at": stamp, "data": data}
        if correlation_id:
            body["correlation_id"] = correlation_id
        return self._c.request("POST", "/events", body=body, idempotency_key=eid)


class _Integrations:
    def __init__(self, client: "Client") -> None:
        self._c = client

    def health(self) -> Dict[str, Any]:
        return self._c.request("GET", "/integrations/health")


class Client:
    """Client for the EZ Calling AI integration API.

    Every write carries an idempotency key that is created once and reused by every retry, so a retry never creates a second order or a second call.
    """

    def __init__(self, api_key: Optional[str] = None, base_url: Optional[str] = None, signing_secret: Optional[str] = None, timeout: float = 10.0,
                 max_retries: int = 3, retry_base: float = 0.5, sleep: Callable[[float], None] = time.sleep, rng: Callable[[], float] = random.random, now: Callable[[], float] = time.time,
                 on_retry: Optional[Callable[[Dict[str, Any]], None]] = None) -> None:
        api_key = api_key or os.environ.get("EZ_CALLING_API_KEY")
        base_url = base_url or os.environ.get("EZ_CALLING_BASE_URL")
        if not api_key:
            raise TypeError("Give the API key (api_key or EZ_CALLING_API_KEY)")
        if not base_url:
            raise TypeError("Give the base URL of your EZ Calling AI deployment (base_url or EZ_CALLING_BASE_URL)")
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.signing_secret = signing_secret
        self.timeout = timeout
        self.max_retries = max_retries
        self.retry_base = retry_base
        self._sleep = sleep
        self._rng = rng
        self._now = now
        self._on_retry = on_retry
        self.events = _Events(self)
        self.orders = _Orders(self)
        self.integrations = _Integrations(self)

    def request(self, method: str, path: str, body: Any = None, idempotency_key: Optional[str] = None) -> Any:
        raw = None if body is None else json.dumps(body, separators=(",", ":"), ensure_ascii=False)
        key = (idempotency_key or f"sdk_{uuid.uuid4()}") if method in _WRITE else None
        url = f"{self.base_url}/api/{API_VERSION}{path}"
        attempt = 0
        while True:
            headers = {"Authorization": f"Bearer {self.api_key}", "Accept": "application/json", "User-Agent": f"ez-calling-python/{VERSION}"}
            if raw is not None:
                headers["Content-Type"] = "application/json"
            if key:
                headers["Idempotency-Key"] = key
            if self.signing_secret and raw is not None:
                headers["X-VAP-Signature"] = build_signature_header(self.signing_secret, raw, int(self._now()))
            request = urllib.request.Request(url, data=None if raw is None else raw.encode("utf-8"), headers=headers, method=method)
            try:
                with urllib.request.urlopen(request, timeout=self.timeout) as response:
                    text = response.read().decode("utf-8")
                    return json.loads(text) if text else None
            except urllib.error.HTTPError as http:
                text = http.read().decode("utf-8", "replace")
                try:
                    parsed = json.loads(text) if text else None
                except ValueError:
                    parsed = None
                error = error_for(http.code, parsed, http.headers)
                if http.code in _RETRY_STATUSES and attempt < self.max_retries:
                    self._wait(attempt, http.code, error.retry_after_seconds)
                    attempt += 1
                    continue
                raise error from None
            except (urllib.error.URLError, socket.timeout, TimeoutError, OSError) as cause:
                if attempt < self.max_retries:
                    self._wait(attempt, None, None)
                    attempt += 1
                    continue
                timed_out = isinstance(cause, (socket.timeout, TimeoutError)) or "timed out" in str(cause)
                raise ConnectionError_(f"The request timed out after {self.timeout} s" if timed_out else f"The request could not be sent: {cause}", code="timeout" if timed_out else "connection") from None

    def _wait(self, attempt: int, status: Optional[int], retry_after: Optional[float]) -> None:
        exponential = min(self.retry_base * (2 ** attempt), 8.0)
        delay = min(retry_after, 60.0) if retry_after is not None else exponential / 2 + self._rng() * exponential / 2
        if self._on_retry:
            self._on_retry({"attempt": attempt + 1, "status": status, "delay": delay})
        self._sleep(delay)
