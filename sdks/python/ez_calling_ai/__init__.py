"""EZ Calling AI SDK for Python (preview 0.1.0, API v1). No dependencies."""
from .client import API_VERSION, VERSION, Client
from .errors import (
    AuthenticationError, ConflictError, ConnectionError_ as ConnectionError, EzCallingError, NotFoundError, PermissionError_ as PermissionError,
    PlanLimitError, RateLimitError, ServerError, SignatureVerificationError, ValidationError, error_for,
)
from .webhooks import SIGNATURE_HEADER, build_signature_header, construct_webhook_event, verify_webhook_signature

__all__ = [
    "API_VERSION", "VERSION", "Client", "EzCallingError", "AuthenticationError", "PermissionError", "PlanLimitError", "NotFoundError", "ConflictError", "ValidationError",
    "RateLimitError", "ServerError", "ConnectionError", "SignatureVerificationError", "error_for", "SIGNATURE_HEADER", "build_signature_header",
    "construct_webhook_event", "verify_webhook_signature",
]
