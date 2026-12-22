import { AppError, DEFAULT_DISPOSITIONS, DISPOSITION_CATEGORIES, NOTE_LIMITS, newId } from '../../common/platform.mjs';

/** True when the text holds a run of 13 to 19 digits that passes the Luhn check: a payment card number must never be written into a note (plan 15.2). */
export function containsCardNumber(text) {
  for (const m of String(text).matchAll(/(?:\d[ -]?){13,19}/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    let sum = 0; let dbl = false;
    for (let i = digits.length - 1; i >= 0; i -= 1) { let d = Number(digits[i]); if (dbl) { d *= 2; if (d > 9) d -= 9; } sum += d; dbl = !dbl; }
    if (sum % 10 === 0) return true;
  }
  return false;
}

/**
 * After-call work (plan 4.8): disposition codes, one disposition per call and free-text notes. An agent can only write about a call that was offered to them
 * and that they took. Supervisors can record or correct a disposition for any call. Notes are never edited, so what was written stays what was written.
 */
export function createDispositions(core, { settings }) {
  const { db, clock, services } = core;
  const codes = db.table('disposition_codes');
  const records = db.table('call_dispositions');
  const notes = db.table('agent_notes');
  const transfers = db.table('agent_transfers');
  const now = () => clock.now().toISOString();
  const fail = (path, message) => new AppError('VALIDATION_FAILED', undefined, { details: [{ path, message }] });

  const publicCode = (c) => ({ id: c.id, code: c.code, label: c.label, category: c.category, requiresNote: c.requires_note, active: c.active, isDefault: c.is_default, sortOrder: c.sort_order });

  /** The workspace's codes, created from the defaults the first time they are needed. Runs inside a transaction. */
  function seed(businessId) {
    if (codes.count((c) => c.business_id === businessId) > 0) return;
    const stamp = now();
    DEFAULT_DISPOSITIONS.forEach((d, i) => codes.insert({ id: newId(), business_id: businessId, code: d.code, label: d.label, category: d.category, requires_note: d.requiresNote, active: true, is_default: true, sort_order: (i + 1) * 10, created_at: stamp, updated_at: stamp }));
  }
  const ensureSeed = async (businessId) => { if (codes.count((c) => c.business_id === businessId) === 0) await db.transaction(async () => seed(businessId)); };

  const tookCall = (businessId, callId, agentId) => transfers.findOne((t) => t.business_id === businessId && t.call_id === callId && t.agent_id === agentId && ['connected', 'completed'].includes(t.status));
  const offeredCall = (businessId, callId, agentId) => transfers.findOne((t) => t.business_id === businessId && t.call_id === callId && t.agent_id === agentId);

  const d = {
    tookCall, offeredCall,

    async listCodes(businessId, { activeOnly = false } = {}) {
      await ensureSeed(businessId);
      return { items: codes.find((c) => c.business_id === businessId && (!activeOnly || c.active)).sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label)).map(publicCode), categories: DISPOSITION_CATEGORIES };
    },

    async createCode({ businessId, actorUser, code, label, category, requiresNote = false }) {
      return db.transaction(async () => {
        seed(businessId);
        if (codes.findOne((c) => c.business_id === businessId && c.code === code)) throw new AppError('CONFLICT', 'A code with this key already exists');
        const stamp = now();
        const max = Math.max(0, ...codes.find((c) => c.business_id === businessId).map((c) => c.sort_order));
        const row = codes.insert({ id: newId(), business_id: businessId, code, label, category, requires_note: requiresNote, active: true, is_default: false, sort_order: max + 10, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'disposition_code.created', targetType: 'disposition_code', targetId: row.id, metadata: { code, category } });
        return publicCode(row);
      });
    },

    async updateCode({ businessId, actorUser, id, patch }) {
      return db.transaction(async () => {
        const row = codes.get(id);
        if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Disposition code not found');
        const next = { updated_at: now() };
        if (patch.label !== undefined) next.label = patch.label;
        if (patch.category !== undefined) next.category = patch.category;
        if (patch.requiresNote !== undefined) next.requires_note = patch.requiresNote;
        if (patch.active !== undefined) next.active = patch.active;
        if (patch.sortOrder !== undefined) next.sort_order = patch.sortOrder;
        const updated = codes.update(id, next);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'disposition_code.updated', targetType: 'disposition_code', targetId: id, metadata: { fields: Object.keys(patch) } });
        return publicCode(updated);
      });
    },

    publicRecord(r) {
      return { id: r.id, callId: r.call_id, agentId: r.agent_id, code: r.code, category: r.category, note: r.note, followUpAt: r.follow_up_at, recordedAt: r.created_at, updatedAt: r.updated_at };
    },

    forCall: (businessId, callId) => { const r = records.findOne((x) => x.business_id === businessId && x.call_id === callId); return r ? d.publicRecord(r) : null; },

    /** Record (or change) how a call ended. `agentId` is the agent who took it, or null when a supervisor records it for a call nobody took. */
    async record({ businessId, actorUser, callId, agentId, code, note, followUpAt }) {
      const text = note?.trim() ? note.trim() : null;
      if (text && containsCardNumber(text)) throw fail('note', 'must not contain a payment card number');
      return db.transaction(async () => {
        seed(businessId);
        const call = services.calls.get(businessId, callId);
        if (!call) throw new AppError('NOT_FOUND', 'Call not found');
        const row = codes.findOne((c) => c.business_id === businessId && c.code === code);
        if (!row || !row.active) throw fail('code', 'is not an active disposition code');
        if (row.requires_note && !text) throw fail('note', `is required for "${row.label}"`);
        if (followUpAt && Date.parse(followUpAt) <= clock.nowMs() - 60_000) throw fail('followUpAt', 'must be in the future');
        const stamp = now();
        const existing = records.findOne((r) => r.call_id === callId);
        if (existing && agentId && existing.agent_id && existing.agent_id !== agentId) throw new AppError('CONFLICT', 'Another agent already recorded how this call ended');
        const cols = { agent_id: agentId ?? existing?.agent_id ?? null, code: row.code, category: row.category, note: text, follow_up_at: followUpAt ?? null, updated_at: stamp };
        const saved = existing ? records.update(existing.id, cols) : records.insert({ id: newId(), business_id: businessId, call_id: callId, ...cols, created_by: actorUser.id, created_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: existing ? 'call_disposition.changed' : 'call_disposition.recorded', targetType: 'call', targetId: callId, metadata: { code: row.code, category: row.category, hasNote: Boolean(text) } });
        return d.publicRecord(saved);
      });
    },

    // ---- notes

    publicNote: (n) => ({ id: n.id, callId: n.call_id, customerId: n.customer_id, agentId: n.agent_id, body: n.body, createdAt: n.created_at, authorUserId: n.author_user_id }),
    listNotes: (businessId, callId) => notes.find((n) => n.business_id === businessId && n.call_id === callId).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(d.publicNote),

    async addNote({ businessId, actorUser, callId, agentId, body }) {
      const text = String(body).trim();
      if (!text) throw fail('body', 'cannot be empty');
      if (text.length > NOTE_LIMITS.maxLength) throw fail('body', `can be at most ${NOTE_LIMITS.maxLength} characters`);
      if (containsCardNumber(text)) throw fail('body', 'must not contain a payment card number');
      return db.transaction(async () => {
        const call = services.calls.get(businessId, callId);
        if (!call) throw new AppError('NOT_FOUND', 'Call not found');
        if (notes.count((n) => n.call_id === callId) >= NOTE_LIMITS.perCall) throw new AppError('CONFLICT', `A call can have at most ${NOTE_LIMITS.perCall} notes`);
        const row = notes.insert({ id: newId(), business_id: businessId, call_id: callId, customer_id: call.customer_id ?? null, agent_id: agentId ?? null, author_user_id: actorUser.id, body: text, created_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'agent_note.added', targetType: 'call', targetId: callId, metadata: { length: text.length } });
        return d.publicNote(row);
      });
    },

    /** Calls this agent took that still have no disposition. */
    /** @param {any} businessId @param {any} agentId @param {any} [options] */
    missingFor(businessId, agentId, { sinceMs } = {}) {
      const since = sinceMs ? new Date(sinceMs).toISOString() : '';
      return transfers.find((t) => t.business_id === businessId && t.agent_id === agentId && ['connected', 'completed'].includes(t.status) && t.offered_at >= since)
        .filter((t) => !records.findOne((r) => r.call_id === t.call_id));
    },

    /** True while the agent in wrap-up still owes a disposition for the call that put them there (and the grace period has not run out). */
    pendingFor(presenceRow) {
      if (!presenceRow || presenceRow.state !== 'WRAP_UP' || !presenceRow.current_call_id) return false;
      if (!settings.get(presenceRow.business_id).requireDisposition) return false;
      const graceEnds = Date.parse(presenceRow.wrap_up_until ?? presenceRow.state_since) + 10 * 60_000;
      if (clock.nowMs() > graceEnds) return false; // never keep a person in wrap-up for ever; the supervisor view counts what is still missing
      const took = tookCall(presenceRow.business_id, presenceRow.current_call_id, presenceRow.agent_id);
      return Boolean(took) && !records.findOne((r) => r.call_id === presenceRow.current_call_id);
    },

    /** Counts for the supervisor wall and the analytics: dispositions by category over a window, and calls taken without one. */
    summary(businessId, sinceMs) {
      const since = new Date(sinceMs).toISOString();
      const rows = records.find((r) => r.business_id === businessId && r.created_at >= since);
      const byCategory = {}; const byCode = {};
      for (const r of rows) { byCategory[r.category] = (byCategory[r.category] ?? 0) + 1; byCode[r.code] = (byCode[r.code] ?? 0) + 1; }
      const taken = transfers.find((t) => t.business_id === businessId && ['connected', 'completed'].includes(t.status) && t.offered_at >= since);
      const missing = taken.filter((t) => !records.findOne((r) => r.call_id === t.call_id)).length;
      return { recorded: rows.length, byCategory, byCode, callsTaken: taken.length, withoutDisposition: missing, followUpsDue: rows.filter((r) => r.follow_up_at && r.follow_up_at <= now()).length };
    },
  };
  return d;
}
