import { TABLES } from '../../apps/api/src/storage/schema.mjs';

export const MIN = 60_000; export const HOUR = 3_600_000; export const DAY = 86_400_000;

/** A row of a table with every column present and null, so a test names only what it cares about. */
export const blank = (table, values = {}) => Object.fromEntries(TABLES[table].columns.map((c) => [c, values[c] ?? null]));

const RESULT = { answered: 'answered', no_answer: 'no_answer', busy: 'busy', failed: 'failed' };

/**
 * Put one finished call with its attempts (and optionally ledger rows) straight into the tables, at any time in the past.
 * Used to build weeks of history in a fraction of a second; the real call flow is covered by the voice tests.
 * @param {{ createdMs: number, outcome?: string | null, campaignId?: string | null, customerId?: string | null, orderId?: string | null, purpose?: string,
 *   attempts: Array<{ startMs: number, seconds?: number, result?: 'answered' | 'no_answer' | 'busy' | 'failed', response?: string | null, costMinor?: number, submit?: string, accountId?: string, ledger?: boolean }>,
 *   snapshot?: any }} spec
 */
export function insertCall(t, v, spec) {
  const db = t.app.core.db; const id = crypto.randomUUID();
  const created = new Date(spec.createdMs).toISOString();
  const last = spec.attempts[spec.attempts.length - 1];
  {
    db.table('calls').insert(blank('calls', {
      id, business_id: v.businessId, environment: 'test', campaign_id: spec.campaignId === undefined ? v.campaign.id : spec.campaignId, order_id: spec.orderId ?? null, customer_id: spec.customerId ?? null,
      purpose: spec.purpose ?? 'order_confirmation', status: spec.outcome === null ? 'IN_PROGRESS' : 'COMPLETED', phone: '+8801720000001', snapshot: spec.snapshot ?? {}, attempt_count: spec.attempts.length, max_attempts: 3,
      final_outcome: spec.outcome === undefined ? 'confirmed' : spec.outcome, scheduled_for: created, completed_at: spec.outcome === null ? null : new Date((last?.startMs ?? spec.createdMs) + 60_000).toISOString(),
      correlation_id: `corr-${id}`, created_at: created, updated_at: created,
    }));
    spec.attempts.forEach((a, i) => {
      const attemptId = crypto.randomUUID(); const result = a.result ?? 'answered'; const seconds = a.seconds ?? (result === 'answered' ? 30 : 0);
      const started = new Date(a.startMs).toISOString(); const ended = new Date(a.startMs + (seconds || 20) * 1000).toISOString();
      db.table('call_attempts').insert(blank('call_attempts', {
        id: attemptId, business_id: v.businessId, call_id: id, attempt_no: i + 1, provider_account_id: a.accountId ?? v.account.id, client_reference: attemptId, submit_state: a.submit ?? 'accepted', step: 'done', ivr_state: {},
        provider_outcome: RESULT[result], customer_response: a.response ?? (result === 'answered' ? 'confirm' : null), started_at: started, answered_at: result === 'answered' ? started : null, ended_at: ended, duration_seconds: seconds,
        cost_minor: a.costMinor ?? 0, cost_source: 'estimated', reconcile_checks: 0, created_at: started, updated_at: ended,
      }));
      if (a.ledger) {
        db.table('usage_records').insert(blank('usage_records', { id: crypto.randomUUID(), business_id: v.businessId, environment: 'test', call_id: id, attempt_id: attemptId, provider_account_id: a.accountId ?? v.account.id, kind: 'call_attempt', quantity: 1, cost_minor: a.costMinor ?? 0, currency: 'BDT', cost_source: 'estimated', occurred_at: ended, created_at: ended }));
      }
    });
  }
  return id;
}

export const seedCall = (t, v, spec) => t.app.core.db.transaction(async () => insertCall(t, v, spec));

/** Many calls in one transaction: much faster than one by one. */
export const seedBatch = (t, v, specs) => t.app.core.db.transaction(async () => specs.map((spec) => insertCall(t, v, spec)));

/** Many calls at once: `make(i)` returns the spec of call number i. */
export const seedMany = (t, v, count, make) => seedBatch(t, v, Array.from({ length: count }, (_, i) => make(i)));

export async function seedCustomer(t, v, values = {}) {
  const db = t.app.core.db; const id = crypto.randomUUID(); const stamp = new Date(t.clock.nowMs()).toISOString();
  await db.transaction(async () => db.table('customers').insert(blank('customers', { id, business_id: v.businessId, name: 'Seeded Customer', language: 'bn', phone: `+88017200${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}1`, created_at: stamp, updated_at: stamp, ...values })));
  return id;
}

export const get = async (v, path) => { const r = await v.owner.client.get(`/businesses/${v.businessId}/insights/${path}`); return r; };
