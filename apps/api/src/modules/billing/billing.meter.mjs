import { BILL_UNITS, BILL_UNIT_IDS, METERS, newId } from '../../common/platform.mjs';
import { billableUnits } from './billing.util.mjs';

/**
 * The billing usage ledger (plan section 14: "billing calculation from an immutable usage ledger"). It is built from the records the voice, AI and
 * messaging modules already write (usage_records, ai_usage_records, messages): each source row is copied once, in a fixed unit, tagged with the
 * billing period it was seen in. Only the live environment is billed. Prices are never stored here; they are applied when an invoice is made.
 */
export function createMeterService(core, parts) {
  const { db, clock } = core;
  const ledger = db.table('billing_usage');
  const callRows = db.table('usage_records');
  const aiRows = db.table('ai_usage_records');
  const messages = db.table('messages');
  const assets = db.table('audio_assets');
  const now = () => clock.now().toISOString();

  const AI_KIND_TO_METER = { conversation_seconds: 'ai_conversation_seconds', llm_input_tokens: 'ai_tokens', llm_output_tokens: 'ai_tokens', stt_seconds: 'stt_seconds', tts_characters: 'tts_characters' };
  const CALL_KIND_TO_METER = { call_attempt: 'call_attempts', connected_seconds: 'connected_seconds' };

  /** Source rows not yet in the ledger for a workspace, as { meter, sourceType, sourceId, quantity, costMinor, occurredAt, seen }. */
  function pending(businessId, sub) {
    const from = sub.metered_through ?? sub.created_at;
    const have = new Set(ledger.find((l) => l.business_id === businessId && l.occurred_at >= new Date(Date.parse(from) - 86_400_000).toISOString()).map((l) => `${l.source_type}|${l.source_id}|${l.meter}`));
    const out = [];
    const add = (row) => { if (!have.has(`${row.sourceType}|${row.sourceId}|${row.meter}`) && row.quantity > 0) out.push(row); };
    for (const r of callRows.find((x) => x.business_id === businessId && x.environment === 'live' && x.created_at >= from)) add({ meter: CALL_KIND_TO_METER[r.kind], sourceType: 'usage_records', sourceId: r.id, quantity: r.quantity, costMinor: r.cost_minor, occurredAt: r.occurred_at, seen: r.created_at });
    for (const r of aiRows.find((x) => x.business_id === businessId && x.environment === 'live' && x.created_at >= from)) add({ meter: AI_KIND_TO_METER[r.kind], sourceType: 'ai_usage_records', sourceId: r.id, quantity: r.quantity, costMinor: r.cost_minor, occurredAt: r.created_at, seen: r.created_at });
    for (const m of messages.find((x) => x.business_id === businessId && x.environment === 'live' && x.status === 'sent' && x.created_at >= from)) add({ meter: m.channel === 'whatsapp' ? 'whatsapp_messages' : 'sms_messages', sourceType: 'messages', sourceId: m.id, quantity: 1, costMinor: m.cost_minor ?? 0, occurredAt: m.sent_at ?? m.created_at, seen: m.created_at });
    return out.filter((r) => r.meter);
  }

  const service = {
    /** Copy new usage into the ledger. Safe to repeat and to run from two places at once: a source row is written once. */
    async sync(businessId) {
      const sub = parts.subscriptions.row(businessId);
      if (!sub) return 0;
      if (!pending(businessId, sub).length) return 0;
      return db.transaction(async () => {
        const fresh = parts.subscriptions.row(businessId);
        const rows = pending(businessId, fresh);
        let latest = fresh.metered_through ?? fresh.created_at;
        for (const r of rows) {
          if (ledger.findOne((l) => l.business_id === businessId && l.source_type === r.sourceType && l.source_id === r.sourceId && l.meter === r.meter)) continue;
          ledger.insert({ id: newId(), business_id: businessId, subscription_id: fresh.id, period_seq: fresh.period_seq, meter: r.meter, quantity: Math.round(r.quantity), source_type: r.sourceType, source_id: r.sourceId, provider_cost_minor: r.costMinor ?? 0, occurred_at: r.occurredAt, created_at: now() });
          if (r.seen > latest) latest = r.seen;
        }
        db.table('subscriptions').update(fresh.id, { metered_through: latest });
        return rows.length;
      });
    },

    /** Stored audio is a level, not a flow: one reading per period, written when the period closes. Runs inside the caller's transaction. */
    snapshotStorage(sub) {
      const bytes = assets.find((a) => a.business_id === sub.business_id).reduce((s, a) => s + (a.byte_size ?? 0), 0);
      const mb = Math.ceil(bytes / 1_048_576);
      const sourceId = `${sub.id}:${sub.period_seq}`;
      if (mb > 0 && !ledger.findOne((l) => l.business_id === sub.business_id && l.source_type === 'storage_snapshot' && l.source_id === sourceId)) {
        ledger.insert({ id: newId(), business_id: sub.business_id, subscription_id: sub.id, period_seq: sub.period_seq, meter: 'storage_mb', quantity: mb, source_type: 'storage_snapshot', source_id: sourceId, provider_cost_minor: 0, occurred_at: now(), created_at: now() });
      }
      return mb;
    },
    currentStorageMb: (businessId) => Math.ceil(assets.find((a) => a.business_id === businessId).reduce((s, a) => s + (a.byte_size ?? 0), 0) / 1_048_576),

    /** Raw totals per meter for one billing period. */
    rawTotals(businessId, periodSeq) {
      const totals = {};
      for (const l of ledger.find((x) => x.business_id === businessId && x.period_seq === periodSeq)) totals[l.meter] = (totals[l.meter] ?? 0) + l.quantity;
      return totals;
    },

    /** Billable units used in a period against what the plan includes, and what the overage would cost. */
    summarize(businessId, sub, plan, { periodSeq = sub.period_seq, live = true } = {}) {
      const raw = service.rawTotals(businessId, periodSeq);
      if (live && periodSeq === sub.period_seq) raw.storage_mb = Math.max(raw.storage_mb ?? 0, service.currentStorageMb(businessId));
      const units = {};
      for (const [meterId, meter] of Object.entries(METERS)) units[meter.billUnit] = (units[meter.billUnit] ?? 0) + billableUnits(meterId, raw[meterId] ?? 0);
      // two meters can share a unit only if declared so; here each meter has its own unit, the sum above keeps that safe
      const rows = BILL_UNIT_IDS.map((unit) => {
        const used = units[unit] ?? 0;
        const included = plan.included?.[unit] ?? null;
        const rate = plan.overage_minor?.[unit] ?? 0;
        const over = included === null ? 0 : Math.max(used - included, 0);
        return { unit, label: BILL_UNITS[unit].label, unitName: BILL_UNITS[unit].unit, used, included, share: included ? Math.min(used / included, 1) : included === 0 ? (used > 0 ? 1 : 0) : null, over, rateMinor: rate, overageMinor: over * rate };
      });
      return { periodSeq, rows, overageMinor: rows.reduce((s, r) => s + r.overageMinor, 0), raw };
    },

    /** Provider cost the ledger recorded between two times, split by where it came from, to compare with the provider's own invoice. */
    reconcile({ from, to, providerInvoicedMinor = null }) {
      const rows = ledger.find((l) => l.occurred_at >= from && l.occurred_at < to);
      const bySource = {}; const byBusiness = {};
      for (const l of rows) { bySource[l.source_type] = (bySource[l.source_type] ?? 0) + l.provider_cost_minor; byBusiness[l.business_id] = (byBusiness[l.business_id] ?? 0) + l.provider_cost_minor; }
      const total = rows.reduce((s, l) => s + l.provider_cost_minor, 0);
      return { from, to, entries: rows.length, internalCostMinor: total, bySource, byBusiness: Object.entries(byBusiness).map(([businessId, costMinor]) => ({ businessId, costMinor })), providerInvoicedMinor, differenceMinor: providerInvoicedMinor === null ? null : providerInvoicedMinor - total };
    },

    /** Provider cost the platform paid for a period (information for margin and for the provider invoice reconciliation). */
    providerCostMinor(businessId, periodSeq) {
      return ledger.find((l) => l.business_id === businessId && l.period_seq === periodSeq).reduce((s, l) => s + l.provider_cost_minor, 0);
    },
  };
  return service;
}
