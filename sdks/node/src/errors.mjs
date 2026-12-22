/** Base class of every error the SDK throws. */
export class EzCallingError extends Error {
  /** @param {string} message @param {{ status?: number | null, code?: string | null, details?: any, correlationId?: string | null, retryAfterSeconds?: number | null }} [info] */
  constructor(message, info = {}) {
    super(message);
    this.name = new.target.name;
    this.status = info.status ?? null; this.code = info.code ?? null; this.details = info.details ?? null;
    this.correlationId = info.correlationId ?? null; this.retryAfterSeconds = info.retryAfterSeconds ?? null;
  }
}
export class AuthenticationError extends EzCallingError {}
export class PermissionError extends EzCallingError {}
export class PlanLimitError extends EzCallingError {}
export class NotFoundError extends EzCallingError {}
export class ConflictError extends EzCallingError {}
export class ValidationError extends EzCallingError {}
export class RateLimitError extends EzCallingError {}
export class ServerError extends EzCallingError {}
/** The request never got an answer: a dropped connection or a timeout. */
export class ConnectionError extends EzCallingError {}
/** A webhook did not carry a valid signature. */
export class SignatureVerificationError extends EzCallingError {}

/** The error class for an HTTP status. */
export function errorFor(status, body, headers) {
  const e = body?.error ?? {};
  const retryAfter = Number(headers?.get?.('retry-after') ?? e.details?.retryAfterSeconds);
  const info = { status, code: e.code ?? null, details: e.details ?? null, correlationId: e.correlationId ?? headers?.get?.('x-correlation-id') ?? null, retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : null };
  const message = e.message ?? `The request failed with status ${status}`;
  if (status === 401) return new AuthenticationError(message, info);
  if (status === 403) return new PermissionError(message, info);
  if (status === 402) return new PlanLimitError(message, info);
  if (status === 404) return new NotFoundError(message, info);
  if (status === 409) return new ConflictError(message, info);
  if (status === 429) return new RateLimitError(message, info);
  if (status === 400 || status === 422) return new ValidationError(message, info);
  if (status >= 500) return new ServerError(message, info);
  return new EzCallingError(message, info);
}
