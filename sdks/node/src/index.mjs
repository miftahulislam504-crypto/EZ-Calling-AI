import { randomUUID } from 'node:crypto';
import { ConnectionError, EzCallingError, errorFor } from './errors.mjs';
import { buildSignatureHeader } from './webhooks.mjs';

export * from './errors.mjs';
export { SIGNATURE_HEADER, buildSignatureHeader, constructWebhookEvent, verifyWebhookSignature } from './webhooks.mjs';
export const VERSION = '0.1.0';
export const API_VERSION = 'v1';

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const WRITE = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const enc = encodeURIComponent;
const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Client for the EZ Calling AI integration API (events, orders, health check).
 * Every write carries an idempotency key that is created once and reused by every retry, so a retry can never create a second order or a second call.
 */
export class Client {
  /**
   * @param {{ apiKey?: string, baseUrl?: string, signingSecret?: string, timeoutMs?: number, maxRetries?: number, retryBaseMs?: number, fetch?: typeof fetch, sleep?: (ms: number) => Promise<void>, random?: () => number, now?: () => number, onRetry?: (info: { attempt: number, status: number | null, delayMs: number }) => void }} [options]
   */
  constructor(options = {}) {
    const apiKey = options.apiKey ?? process.env.EZ_CALLING_API_KEY; const baseUrl = options.baseUrl ?? process.env.EZ_CALLING_BASE_URL;
    if (!apiKey) throw new TypeError('Give the API key (apiKey or EZ_CALLING_API_KEY)');
    if (!baseUrl) throw new TypeError('Give the base URL of your EZ Calling AI deployment (baseUrl or EZ_CALLING_BASE_URL)');
    this.apiKey = apiKey; this.baseUrl = String(baseUrl).replace(/\/+$/, ''); this.signingSecret = options.signingSecret ?? null;
    this.timeoutMs = options.timeoutMs ?? 10_000; this.maxRetries = options.maxRetries ?? 3; this.retryBaseMs = options.retryBaseMs ?? 500;
    this.fetch = options.fetch ?? globalThis.fetch; this.sleep = options.sleep ?? sleepFor; this.random = options.random ?? Math.random; this.now = options.now ?? Date.now; this.onRetry = options.onRetry ?? null;
    if (typeof this.fetch !== 'function') throw new TypeError('This runtime has no fetch. Use Node.js 18 or later, or pass options.fetch');
    this.events = { send: (event, opts) => this.#sendEvent(event, opts) };
    this.orders = {
      create: (order, opts) => this.request('POST', '/orders', { body: order, ...opts }),
      update: (ref, changes, opts) => this.request('PATCH', `/orders/${enc(ref)}`, { body: changes, ...opts }),
      cancel: (ref, { reason, mode } = {}, opts) => this.request('POST', `/orders/${enc(ref)}/cancel`, { body: { ...(mode ? { mode } : {}), ...(reason ? { reason } : {}) }, ...opts }),
      get: (ref, opts) => this.request('GET', `/orders/${enc(ref)}`, opts),
    };
    this.integrations = { health: (opts) => this.request('GET', '/integrations/health', opts) };
  }

  /** Send a business event. `eventId` doubles as the idempotency key unless one is given. */
  #sendEvent({ eventType, data, eventId, occurredAt, schemaVersion = '1.0', correlationId }, opts = {}) {
    const id = eventId ?? `evt_${randomUUID().replaceAll('-', '')}`;
    return this.request('POST', '/events', { body: { event_id: id, event_type: eventType, schema_version: schemaVersion, occurred_at: occurredAt ?? new Date(this.now()).toISOString(), ...(correlationId ? { correlation_id: correlationId } : {}), data }, idempotencyKey: id, ...opts });
  }

  /**
   * One request with retries. Returns the parsed body; throws a typed error.
   * @param {string} method @param {string} path path below /api/v1
   * @param {{ body?: any, idempotencyKey?: string, headers?: Record<string, string> }} [opts]
   */
  async request(method, path, { body, idempotencyKey, headers = {} } = {}) {
    const raw = body === undefined ? undefined : JSON.stringify(body);
    const key = WRITE.has(method) ? (idempotencyKey ?? `sdk_${randomUUID()}`) : null;
    for (let attempt = 0; ; attempt += 1) {
      const h = { authorization: `Bearer ${this.apiKey}`, accept: 'application/json', 'user-agent': `ez-calling-node/${VERSION}`, ...(raw !== undefined ? { 'content-type': 'application/json' } : {}), ...(key ? { 'idempotency-key': key } : {}), ...headers };
      if (this.signingSecret && raw !== undefined) h['x-vap-signature'] = buildSignatureHeader(this.signingSecret, raw, Math.floor(this.now() / 1000));
      let res;
      try {
        const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try { res = await this.fetch(`${this.baseUrl}/api/${API_VERSION}${path}`, { method, headers: h, body: raw, signal: controller.signal }); } finally { clearTimeout(timer); }
      } catch (cause) {
        if (attempt < this.maxRetries) { await this.#wait(attempt, null, null); continue; }
        throw new ConnectionError(cause?.name === 'AbortError' ? `The request timed out after ${this.timeoutMs} ms` : `The request could not be sent: ${cause?.message ?? cause}`, { code: cause?.name === 'AbortError' ? 'timeout' : 'connection' });
      }
      const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      if (res.ok) return json;
      const error = errorFor(res.status, json, res.headers);
      if (RETRY_STATUSES.has(res.status) && attempt < this.maxRetries) { await this.#wait(attempt, res.status, error.retryAfterSeconds); continue; }
      throw error;
    }
  }

  async #wait(attempt, status, retryAfterSeconds) {
    const exponential = Math.min(this.retryBaseMs * 2 ** attempt, 8000);
    const delayMs = retryAfterSeconds !== null && retryAfterSeconds !== undefined ? Math.min(retryAfterSeconds * 1000, 60_000) : Math.round(exponential / 2 + (this.random() * exponential) / 2);
    this.onRetry?.({ attempt: attempt + 1, status, delayMs });
    await this.sleep(delayMs);
  }
}

export { EzCallingError };
