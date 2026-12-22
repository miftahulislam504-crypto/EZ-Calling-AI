"""Errors raised by the SDK. Every one of them is an EzCallingError."""
from __future__ import annotations

from typing import Any, Optional


class EzCallingError(Exception):
    def __init__(self, message: str, *, status: Optional[int] = None, code: Optional[str] = None, details: Any = None,
                 correlation_id: Optional[str] = None, retry_after_seconds: Optional[float] = None) -> None:
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code
        self.details = details
        self.correlation_id = correlation_id
        self.retry_after_seconds = retry_after_seconds


class AuthenticationError(EzCallingError): ...
class PermissionError_(EzCallingError): ...
class PlanLimitError(EzCallingError): ...
class NotFoundError(EzCallingError): ...
class ConflictError(EzCallingError): ...
class ValidationError(EzCallingError): ...
class RateLimitError(EzCallingError): ...
class ServerError(EzCallingError): ...
class ConnectionError_(EzCallingError):
    """The request never got an answer: a dropped connection or a timeout."""
class SignatureVerificationError(EzCallingError):
    """A webhook did not carry a valid signature."""


def error_for(status: int, body: Any, headers: Any = None) -> EzCallingError:
    e = (body or {}).get("error", {}) if isinstance(body, dict) else {}
    raw = headers.get("retry-after") if headers is not None else None
    details = e.get("details")
    if raw is None and isinstance(details, dict):
        raw = details.get("retryAfterSeconds")
    try:
        retry = float(raw) if raw is not None else None
    except (TypeError, ValueError):
        retry = None
    info = dict(status=status, code=e.get("code"), details=e.get("details"),
                correlation_id=e.get("correlationId") or (headers.get("x-correlation-id") if headers is not None else None), retry_after_seconds=retry)
    message = e.get("message") or f"The request failed with status {status}"
    if status == 401: return AuthenticationError(message, **info)
    if status == 403: return PermissionError_(message, **info)
    if status == 402: return PlanLimitError(message, **info)
    if status == 404: return NotFoundError(message, **info)
    if status == 409: return ConflictError(message, **info)
    if status == 429: return RateLimitError(message, **info)
    if status in (400, 422): return ValidationError(message, **info)
    if status >= 500: return ServerError(message, **info)
    return EzCallingError(message, **info)
