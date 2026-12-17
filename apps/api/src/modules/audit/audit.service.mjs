import { getContext, redact, sha256Hex, newId, v } from '../../common/platform.mjs';
import { clampLimit, decodeCursor, encodeCursor } from '../../common/pagination.mjs';

const GENESIS = '0'.repeat(64);
const PLATFORM_CHAIN = 'platform';

/** Stable JSON: object keys sorted so the hash does not depend on insertion order. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

function hashEntry(e) {
  return sha256Hex(canonical([e.prev_hash, e.chain, e.seq, e.business_id, e.actor_type, e.actor_user_id, e.action, e.target_type, e.target_id, e.outcome, e.ip, e.user_agent, e.correlation_id, e.metadata, e.occurred_at]));
}

export const auditQuerySchema = v.object({
  action: v.optional(v.string({ max: 100 })),
  actorUserId: v.optional(v.uuid()),
  outcome: v.optional(v.oneOf(['success', 'failure', 'denied'])),
  from: v.optional(v.string({ max: 40 })),
  to: v.optional(v.string({ max: 40 })),
  limit: v.optional(v.integer({ min: 1, max: 100 })),
  cursor: v.optional(v.string({ max: 200 })),
});

/**
 * Append-only, hash-chained audit log (plan section 4.1, 10.1, 15.1).
 * One chain per business plus one platform chain. A change to any stored entry breaks every later hash,
 * which `verify` reports. Entries are written in the same transaction as the action they describe.
 */
export function createAuditService({ db, clock, metrics }) {
  const table = db.table('audit_logs');
  const recorded = metrics.counter('audit_events_total', 'Audit entries written', ['outcome']);

  const head = (chain) => table.find((r) => r.chain === chain).reduce((best, r) => (!best || r.seq > best.seq ? r : best), null);

  return {
    /**
     * @param {{ businessId?: string | null, actor?: { type?: 'user'|'system'|'api_key', userId?: string | null },
     *   action: string, targetType?: string, targetId?: string, outcome?: 'success'|'failure'|'denied', metadata?: Record<string, unknown> }} entry
     */
    async record({ businessId = null, actor, action, targetType = null, targetId = null, outcome = 'success', metadata = {} }) {
      const ctx = getContext();
      return db.transaction(async () => {
        const chain = businessId ?? PLATFORM_CHAIN;
        const prev = head(chain);
        const row = {
          id: newId(), chain, seq: (prev?.seq ?? 0) + 1, business_id: businessId,
          actor_type: actor?.type ?? (actor?.userId || ctx.actorId ? 'user' : 'system'),
          actor_user_id: actor?.userId ?? ctx.actorId ?? null,
          action, target_type: targetType, target_id: targetId, outcome,
          ip: ctx.ip ?? null, user_agent: ctx.userAgent ?? null, correlation_id: ctx.correlationId ?? null,
          metadata: redact(metadata), occurred_at: clock.now().toISOString(),
          prev_hash: prev?.hash ?? GENESIS, hash: '',
        };
        row.hash = hashEntry(row);
        table.insert(row);
        recorded.inc({ outcome });
        return row;
      });
    },

    /** Newest first. Tenant scoping is mandatory: pass a business id, or null for the platform chain. */
    list(businessId, query = {}) {
      const limit = clampLimit(query.limit);
      const chain = businessId ?? PLATFORM_CHAIN;
      const cursor = decodeCursor(query.cursor);
      let rows = table.find((r) => r.chain === chain);
      if (query.action) rows = rows.filter((r) => r.action.startsWith(query.action));
      if (query.actorUserId) rows = rows.filter((r) => r.actor_user_id === query.actorUserId);
      if (query.outcome) rows = rows.filter((r) => r.outcome === query.outcome);
      if (query.from) rows = rows.filter((r) => r.occurred_at >= query.from);
      if (query.to) rows = rows.filter((r) => r.occurred_at <= query.to);
      rows.sort((a, b) => b.seq - a.seq);
      if (cursor?.seq) rows = rows.filter((r) => r.seq < cursor.seq);
      const page = rows.slice(0, limit);
      return { items: page, nextCursor: rows.length > limit ? encodeCursor({ seq: page[page.length - 1].seq }) : null };
    },

    /** Walk the chain from the first entry and report the first inconsistency. */
    verify(businessId) {
      const chain = businessId ?? PLATFORM_CHAIN;
      const rows = table.find((r) => r.chain === chain).sort((a, b) => a.seq - b.seq);
      let prevHash = GENESIS;
      for (const [index, row] of rows.entries()) {
        if (row.seq !== index + 1 || row.prev_hash !== prevHash || hashEntry(row) !== row.hash) {
          return { valid: false, checked: index, firstBrokenSeq: row.seq, firstBrokenId: row.id };
        }
        prevHash = row.hash;
      }
      return { valid: true, checked: rows.length, firstBrokenSeq: null, firstBrokenId: null };
    },

    /** PII access logging (plan section 10.1). Used whenever a screen or API reveals customer personal data. */
    recordPiiAccess({ businessId, actor, subjectType, subjectId, fields, purpose }) {
      return this.record({ businessId, actor, action: 'pii.accessed', targetType: subjectType, targetId: subjectId, metadata: { fields, purpose } });
    },

    toPublic: (row) => ({
      id: row.id, seq: row.seq, occurredAt: row.occurred_at, actorType: row.actor_type, actorUserId: row.actor_user_id,
      action: row.action, targetType: row.target_type, targetId: row.target_id, outcome: row.outcome,
      ip: row.ip, correlationId: row.correlation_id, metadata: row.metadata, hash: row.hash,
    }),
  };
}
