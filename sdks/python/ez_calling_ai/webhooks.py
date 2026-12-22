"""Webhook verification. The header is `x-vap-signature: t=<unix seconds>,v1=<hex>[,v1=<hex>]`; v1 is HMAC-SHA256(secret, "<t>.<raw body>")."""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import time
from typing import Any, Dict, Iterable, Optional, Union

from .errors import SignatureVerificationError

SIGNATURE_HEADER = "x-vap-signature"
_HEX64 = re.compile(r"^[0-9a-fA-F]{64}$")


def sign_body(secret: str, timestamp: int, body: str) -> str:
    return hmac.new(secret.encode("utf-8"), f"{timestamp}.{body}".encode("utf-8"), hashlib.sha256).hexdigest()


def build_signature_header(secret: str, body: str, timestamp: Optional[int] = None) -> str:
    ts = int(time.time()) if timestamp is None else timestamp
    return f"t={ts},v1={sign_body(secret, ts, body)}"


def _parse(header: Optional[str]):
    if not isinstance(header, str) or not header or len(header) > 1024:
        return None
    timestamp = None
    signatures = []
    for part in header.split(","):
        if "=" not in part:
            return None
        key, value = part.split("=", 1)
        key, value = key.strip(), value.strip()
        if key == "t" and re.fullmatch(r"\d{9,12}", value):
            timestamp = int(value)
        elif key == "v1" and _HEX64.match(value):
            signatures.append(value.lower())
    return (timestamp, signatures) if timestamp is not None and signatures else None


def verify_webhook_signature(payload: Union[str, bytes], header: Optional[str], secret: Optional[str] = None, secrets: Optional[Iterable[str]] = None,
                             tolerance_seconds: int = 300, now: Optional[float] = None) -> Dict[str, Any]:
    """`payload` must be the exact bytes received. Returns {"valid": bool, "reason": ..., "timestamp": ...}."""
    keys = list(secrets) if secrets is not None else ([secret] if secret else [])
    if not keys:
        raise TypeError("Give the signing secret")
    if not header:
        return {"valid": False, "reason": "missing_header"}
    parsed = _parse(header)
    if parsed is None:
        return {"valid": False, "reason": "malformed"}
    timestamp, signatures = parsed
    current = time.time() if now is None else now
    if abs(current - timestamp) > tolerance_seconds:
        return {"valid": False, "reason": "timestamp_out_of_tolerance", "timestamp": timestamp}
    body = payload.decode("utf-8") if isinstance(payload, (bytes, bytearray)) else str(payload)
    for key in keys:
        expected = sign_body(key, timestamp, body)
        for given in signatures:
            if hmac.compare_digest(given, expected):
                return {"valid": True, "timestamp": timestamp}
    return {"valid": False, "reason": "no_matching_signature", "timestamp": timestamp}


def construct_webhook_event(payload: Union[str, bytes], header: Optional[str], **kwargs: Any) -> Any:
    """Verify a webhook and return its parsed JSON, or raise SignatureVerificationError."""
    result = verify_webhook_signature(payload, header, **kwargs)
    if not result["valid"]:
        raise SignatureVerificationError(f"The webhook signature is not valid ({result['reason']})", code=result["reason"])
    try:
        return json.loads(payload.decode("utf-8") if isinstance(payload, (bytes, bytearray)) else payload)
    except ValueError as exc:
        raise SignatureVerificationError("The webhook body is not valid JSON", code="invalid_body") from exc
