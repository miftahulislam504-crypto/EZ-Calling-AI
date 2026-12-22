// Consistent error contract shared by the API and the dashboard (plan section 11.3).

export const ERROR_CODES = Object.freeze({
  VALIDATION_FAILED: { status: 422, title: 'The request is not valid' },
  BAD_REQUEST: { status: 400, title: 'The request could not be understood' },
  UNAUTHENTICATED: { status: 401, title: 'Authentication is required' },
  INVALID_CREDENTIALS: { status: 401, title: 'Email or password is incorrect' },
  INVALID_MFA_CODE: { status: 401, title: 'The verification code is incorrect or expired' },
  FORBIDDEN: { status: 403, title: 'You do not have permission to perform this action' },
  CSRF_FAILED: { status: 403, title: 'The request origin could not be verified' },
  MFA_ENROLLMENT_REQUIRED: { status: 403, title: 'Two-step verification must be enabled for this role' },
  MFA_REQUIRED_BY_POLICY: { status: 403, title: 'Two-step verification cannot be disabled for this role' },
  BUSINESS_SUSPENDED: { status: 403, title: 'This workspace is suspended' },
  REGISTRATION_CLOSED: { status: 403, title: 'Self-service registration is not available' },
  PASSWORD_CHANGE_REQUIRED: { status: 403, title: 'You must change your password before continuing' },
  VERIFICATION_REQUIRED: { status: 403, title: 'The business must be verified before this can be used' },
  PAYMENT_REQUIRED: { status: 402, title: 'Payment is required to continue' },
  PLAN_LIMIT_REACHED: { status: 402, title: 'Your plan limit has been reached' },
  FEATURE_NOT_IN_PLAN: { status: 402, title: 'This feature is not part of your plan' },
  SUBSCRIPTION_INACTIVE: { status: 402, title: 'The subscription is not active' },
  TOKEN_INVALID: { status: 400, title: 'The link is invalid or has expired' },
  NOT_FOUND: { status: 404, title: 'The requested resource was not found' },
  METHOD_NOT_ALLOWED: { status: 405, title: 'The method is not allowed for this resource' },
  INVITATION_INVALID: { status: 410, title: 'The invitation is invalid or has expired' },
  CONFLICT: { status: 409, title: 'The request conflicts with the current state' },
  PAYLOAD_TOO_LARGE: { status: 413, title: 'The request body is too large' },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, title: 'Content-Type must be application/json' },
  RATE_LIMITED: { status: 429, title: 'Too many requests' },
  LOGIN_LOCKED: { status: 429, title: 'Too many failed attempts. Try again later' },
  INTERNAL: { status: 500, title: 'An unexpected error occurred' },
  SERVICE_UNAVAILABLE: { status: 503, title: 'The service is temporarily unavailable' },
  OVERLOADED: { status: 503, title: 'The server is busy, try again in a moment' }, // Phase 8 part 5: load shedding on one instance
});

/** @typedef {keyof typeof ERROR_CODES} ErrorCode */

export class AppError extends Error {
  /**
   * @param {ErrorCode} code
   * @param {string} [message]
   * @param {{ details?: unknown, headers?: Record<string, string>, cause?: unknown }} [options]
   */
  constructor(code, message, options = {}) {
    super(message ?? ERROR_CODES[code].title, options.cause ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_CODES[code].status;
    this.details = options.details;
    this.headers = options.headers;
  }
}

/** Public error envelope. Never includes stack traces or internal messages for 5xx errors. */
export function toErrorEnvelope(error, correlationId) {
  if (error instanceof AppError) {
    return {
      status: error.status,
      headers: error.headers ?? {},
      body: { error: { code: error.code, message: error.message, ...(error.details !== undefined ? { details: error.details } : {}), correlationId } },
    };
  }
  return { status: 500, headers: {}, body: { error: { code: 'INTERNAL', message: ERROR_CODES.INTERNAL.title, correlationId } } };
}
