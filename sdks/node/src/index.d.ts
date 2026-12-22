export const VERSION: string;
export const API_VERSION: 'v1';
export const SIGNATURE_HEADER: 'x-vap-signature';

export interface OrderItem { name: string; quantity: number; sku?: string; unit_price?: number }
export interface Consent { transactional?: boolean; promotional?: boolean; source?: string; text_version?: string; recorded_at?: string }
/** Language codes: bn (Bangla), en (English), syl (Sylheti), ctg (Chittagonian), rkt (Rangpuri). */
export type LanguageCode = 'bn' | 'en' | 'syl' | 'ctg' | 'rkt';
export interface Customer { name: string; phone: string; language?: LanguageCode; consent?: Consent }
export interface Order { order_id: string; customer: Customer; items: OrderItem[]; total_amount: number; currency?: string; status?: string; placed_at?: string }
export interface OrderChanges { order_id?: string; customer?: Partial<Customer>; items?: OrderItem[]; total_amount?: number; currency?: string; status?: string; placed_at?: string }

export interface EventInput { eventType: string; data: Record<string, unknown>; eventId?: string; occurredAt?: string; schemaVersion?: '1.0'; correlationId?: string }
export interface AcceptedEvent { id: string; eventId: string; eventType: string; status: string; duplicate: boolean; receivedAt: string; order?: Record<string, any> }
export interface RequestOptions { idempotencyKey?: string; headers?: Record<string, string> }

export interface ClientOptions {
  apiKey?: string; baseUrl?: string; signingSecret?: string; timeoutMs?: number; maxRetries?: number; retryBaseMs?: number;
  fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; random?: () => number; /** milliseconds since 1970; replace it when the clock of the server running the SDK is not reliable */ now?: () => number;
  onRetry?: (info: { attempt: number; status: number | null; delayMs: number }) => void;
}

export class Client {
  constructor(options?: ClientOptions);
  readonly events: { send(event: EventInput, options?: RequestOptions): Promise<AcceptedEvent> };
  readonly orders: {
    create(order: Order, options?: RequestOptions): Promise<AcceptedEvent>;
    update(ref: string, changes: OrderChanges, options?: RequestOptions): Promise<AcceptedEvent>;
    cancel(ref: string, input?: { reason?: string; mode?: 'cancelled' | 'requested' }, options?: RequestOptions): Promise<AcceptedEvent>;
    get(ref: string, options?: RequestOptions): Promise<{ order: Record<string, any> }>;
  };
  readonly integrations: { health(options?: RequestOptions): Promise<{ status: string; apiVersion: string; serverTime: string; environment: string; [key: string]: any }> };
  request<T = any>(method: string, path: string, options?: { body?: unknown; idempotencyKey?: string; headers?: Record<string, string> }): Promise<T>;
}

export interface ErrorInfo { status?: number | null; code?: string | null; details?: any; correlationId?: string | null; retryAfterSeconds?: number | null }
export class EzCallingError extends Error { status: number | null; code: string | null; details: any; correlationId: string | null; retryAfterSeconds: number | null; constructor(message: string, info?: ErrorInfo) }
export class AuthenticationError extends EzCallingError {}
export class PermissionError extends EzCallingError {}
export class PlanLimitError extends EzCallingError {}
export class NotFoundError extends EzCallingError {}
export class ConflictError extends EzCallingError {}
export class ValidationError extends EzCallingError {}
export class RateLimitError extends EzCallingError {}
export class ServerError extends EzCallingError {}
export class ConnectionError extends EzCallingError {}
export class SignatureVerificationError extends EzCallingError {}
export function errorFor(status: number, body: any, headers?: Headers): EzCallingError;

export interface VerifyInput { payload: string | Buffer; header: string | null | undefined; secret?: string; secrets?: string[]; toleranceSeconds?: number; now?: number }
export function verifyWebhookSignature(input: VerifyInput): { valid: boolean; reason?: 'missing_header' | 'malformed' | 'timestamp_out_of_tolerance' | 'no_matching_signature'; timestamp?: number };
export function constructWebhookEvent<T = any>(input: VerifyInput): T;
export function buildSignatureHeader(secret: string, body: string, timestamp?: number): string;
