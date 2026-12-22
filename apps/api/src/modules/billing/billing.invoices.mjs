import { AppError, PRODUCT_NAME, newId } from '../../common/platform.mjs';
import { addDaysIso } from './billing.util.mjs';

/**
 * Invoices (plan section 14). An invoice is created with its lines in one transaction and its lines are never changed afterwards.
 * Only the status and the paid amount move: open -> paid, or open -> void / uncollectible.
 */
export function createInvoicesService(core, parts) {
  const { db, clock, services } = core;
  const invoices = db.table('invoices');
  const lines = db.table('invoice_lines');
  const now = () => clock.now().toISOString();

  const publicInvoice = (i, withLines = false) => ({
    id: i.id, number: i.number, status: i.status, kind: i.kind, periodSeq: i.period_seq, periodStart: i.period_start, periodEnd: i.period_end, currency: i.currency,
    subtotalMinor: i.subtotal_minor, taxRateBps: i.tax_rate_bps, taxMinor: i.tax_minor, totalMinor: i.total_minor, paidMinor: i.paid_minor, dueMinor: Math.max(i.total_minor - i.paid_minor, 0),
    issuedAt: i.issued_at, dueAt: i.due_at, paidAt: i.paid_at, voidedAt: i.voided_at, voidReason: i.void_reason, notes: i.notes, billingDetails: i.billing_details, usageSnapshot: i.usage_snapshot,
    overdue: i.status === 'open' && i.due_at <= now(),
    ...(withLines ? { lines: lines.find((l) => l.invoice_id === i.id).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((l) => ({ id: l.id, kind: l.kind, meter: l.meter, description: l.description, quantity: l.quantity, unitMinor: l.unit_minor, amountMinor: l.amount_minor })) } : {}),
  });

  const billingDetails = (businessId) => {
    const business = services.businesses.get(businessId);
    const p = services.onboarding?.profileRow(businessId) ?? null;
    return { name: p?.legal_name ?? business.name, tradeName: p?.trade_name ?? null, address: [p?.address_line, p?.city, p?.country].filter(Boolean).join(', ') || null, taxId: p?.tax_id ?? null, email: p?.contact_email ?? null };
  };
  const ownerEmails = (businessId) => services.members.listForBusiness(businessId, { role: 'business_owner' }).map((m) => m.email).filter(Boolean);

  const service = {
    publicInvoice,
    get: (businessId, id) => { const i = invoices.get(id); return i && i.business_id === businessId ? i : null; },
    getById: (id) => invoices.get(id),
    list: (businessId) => invoices.find((i) => i.business_id === businessId).reverse().sort((a, b) => b.issued_at.localeCompare(a.issued_at)).map((i) => publicInvoice(i)),
    detail(businessId, id) { const i = service.get(businessId, id); if (!i) throw new AppError('NOT_FOUND', 'Invoice not found'); return publicInvoice(i, true); },
    /** @param {any} [options] */
    listAll({ status, businessId } = {}) {
      return invoices.find((i) => (!status || i.status === status) && (!businessId || i.business_id === businessId)).sort((a, b) => b.issued_at.localeCompare(a.issued_at)).map((i) => ({ ...publicInvoice(i), businessId: i.business_id, businessName: services.businesses.get(i.business_id)?.name ?? null }));
    },
    openOf: (businessId) => invoices.find((i) => i.business_id === businessId && i.status === 'open').sort((a, b) => a.issued_at.localeCompare(b.issued_at)),
    overdueOf: (businessId) => invoices.find((i) => i.business_id === businessId && i.status === 'open' && i.due_at <= now()),
    outstandingMinor: (businessId) => invoices.find((i) => i.business_id === businessId && i.status === 'open').reduce((s, i) => s + (i.total_minor - i.paid_minor), 0),

    /** Create an invoice with its lines. Runs inside the caller's transaction. Returns the stored row. */
    async issue({ businessId, subscription, kind = 'subscription', items, periodSeq = null, periodStart, periodEnd, usageSnapshot = {}, actor = null, dueDays, notes = null, quiet = false }) {
      const settings = parts.settings.get();
      const subtotal = items.reduce((s, l) => s + l.amountMinor, 0);
      const tax = subtotal > 0 ? Math.round((subtotal * settings.taxRateBps) / 10_000) : 0;
      const total = subtotal + tax;
      const stamp = now();
      const days = dueDays ?? settings.invoiceDueDays;
      const row = invoices.insert({
        id: newId(), business_id: businessId, subscription_id: subscription.id, number: parts.settings.nextInvoiceNumber(), status: total <= 0 ? 'paid' : 'open', kind, period_seq: periodSeq, period_start: periodStart, period_end: periodEnd, currency: 'BDT',
        subtotal_minor: subtotal, tax_rate_bps: subtotal > 0 ? settings.taxRateBps : 0, tax_minor: tax, total_minor: total, paid_minor: 0, issued_at: stamp, due_at: addDaysIso(stamp, days), paid_at: total <= 0 ? stamp : null, voided_at: null, void_reason: null,
        usage_snapshot: usageSnapshot, billing_details: billingDetails(businessId), notes, created_by: actor?.id ?? null, created_at: stamp, updated_at: stamp,
      });
      for (const l of items) lines.insert({ id: newId(), business_id: businessId, invoice_id: row.id, kind: l.kind, meter: l.meter ?? null, description: l.description, quantity: l.quantity ?? 1, unit_minor: l.unitMinor ?? l.amountMinor, amount_minor: l.amountMinor, created_at: stamp });
      await services.audit.record({ businessId, actor: actor ? { userId: actor.id } : { type: 'system' }, action: 'billing.invoice.issued', targetType: 'invoice', targetId: row.id, metadata: { number: row.number, totalMinor: total, kind } });
      if (!quiet && total > 0) {
        for (const to of ownerEmails(businessId)) await services.mail.send({ to, kind: 'invoice_issued', businessId, subject: `Invoice ${row.number} from ${PRODUCT_NAME}`, body: `An invoice for BDT ${(total / 100).toFixed(2)} was issued for ${services.businesses.get(businessId).name}. It is due on ${row.due_at.slice(0, 10)}. Open Usage and billing in the dashboard to pay it.` });
        await services.notifications.notify({ businessId, kind: 'invoice_issued', severity: 'info', title: `Invoice ${row.number} issued`, body: `Amount due BDT ${(total / 100).toFixed(2)}, due ${row.due_at.slice(0, 10)}.`, link: '#/billing/invoices', roles: ['business_owner', 'business_admin'], sourceType: 'invoice', sourceRef: row.id });
      }
      return row;
    },

    /** Add a payment to an invoice and close it when it is covered. Runs inside the caller's transaction. */
    async applyPayment(invoiceId, amountMinor) {
      const inv = invoices.get(invoiceId);
      if (!inv || inv.status !== 'open') return { applied: 0, invoice: inv };
      const apply = Math.min(amountMinor, inv.total_minor - inv.paid_minor);
      const paid = inv.paid_minor + apply;
      const settled = paid >= inv.total_minor;
      const row = invoices.update(inv.id, { paid_minor: paid, status: settled ? 'paid' : 'open', paid_at: settled ? now() : null, updated_at: now() });
      if (settled) await parts.subscriptions.afterInvoicePaid(row);
      return { applied: apply, invoice: row };
    },

    async void(businessId, id, reason, actor) {
      return db.transaction(async () => {
        const inv = service.get(businessId, id);
        if (!inv) throw new AppError('NOT_FOUND', 'Invoice not found');
        if (inv.status !== 'open' || inv.paid_minor > 0) throw new AppError('CONFLICT', 'Only an open invoice with no payment can be voided');
        const row = invoices.update(id, { status: 'void', voided_at: now(), void_reason: reason, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'admin.invoice.voided', targetType: 'invoice', targetId: id, metadata: { number: inv.number, reason } });
        await parts.subscriptions.afterInvoicePaid(row);
        return publicInvoice(row, true);
      });
    },

    async markUncollectible(businessId, id, actor) {
      return db.transaction(async () => {
        const inv = service.get(businessId, id);
        if (!inv) throw new AppError('NOT_FOUND', 'Invoice not found');
        if (inv.status !== 'open') throw new AppError('CONFLICT', 'Only an open invoice can be written off');
        const row = invoices.update(id, { status: 'uncollectible', updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'admin.invoice.written_off', targetType: 'invoice', targetId: id, metadata: { number: inv.number, dueMinor: inv.total_minor - inv.paid_minor } });
        return publicInvoice(row, true);
      });
    },

    /** A manual invoice for work the plans do not cover (a premium integration, a set-up fee). Platform administrators only. */
    async issueManual({ businessId, items, notes, dueDays, actor }) {
      return db.transaction(async () => {
        const sub = await parts.subscriptions.ensure(businessId);
        const stamp = now();
        const row = await service.issue({ businessId, subscription: sub, kind: 'manual', items: items.map((l) => ({ kind: l.amountMinor < 0 ? 'credit' : 'addon', description: l.description, quantity: l.quantity ?? 1, unitMinor: l.amountMinor, amountMinor: l.amountMinor * (l.quantity ?? 1) })), periodStart: stamp, periodEnd: stamp, actor, dueDays, notes });
        if (sub.billing_mode === 'wallet') await parts.payments.autoPayFromWallet(businessId);
        return publicInvoice(invoices.get(row.id), true);
      });
    },
  };
  return service;
}
