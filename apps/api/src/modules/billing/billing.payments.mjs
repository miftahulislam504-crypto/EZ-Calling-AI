import { createHmac, timingSafeEqual } from 'node:crypto';
import { AppError, BILLING_DEFAULTS, newId } from '../../common/platform.mjs';

/**
 * Payments and the prepaid wallet (plan section 14: "prepaid wallet or postpaid invoice"). Money reaches the platform in three ways:
 * a payment gateway (a port; only the sandbox adapter exists, so nothing real is charged), a manual payment a platform administrator records
 * after a bank or mobile wallet transfer, and the wallet balance. The wallet is an append-only list of signed amounts; the balance is their sum.
 */
export function createPaymentsService(core, parts) {
  const { db, clock, config, services, metrics } = core;
  const payments = db.table('payments');
  const wallet = db.table('wallet_entries');
  const now = () => clock.now().toISOString();
  const counter = metrics.counter('billing_payments_total', 'Payments by method and result', ['method', 'result']);

  // ---- gateway port ----------------------------------------------------------------------------------------------------
  const sandboxSecret = () => createHmac('sha256', core.config.secrets.key).update('payment-gateway:sandbox').digest('hex');
  const sign = (timestamp, rawBody) => createHmac('sha256', sandboxSecret()).update(`${timestamp}.${rawBody}`).digest('hex');
  const gateways = new Map();
  gateways.set('sandbox', {
    key: 'sandbox', label: 'Sandbox payments (no money moves)', live: false,
    async createCheckout({ paymentId }) {
      const ref = `sbx_${paymentId.replace(/-/g, '').slice(0, 24)}`;
      return { gatewayRef: ref, checkoutUrl: `${config.publicUrl.replace(/\/$/, '')}/#/pay/sandbox/${paymentId}` };
    },
    verifyCallback({ headers, rawBody }) {
      const ts = String(headers['x-sandbox-timestamp'] ?? ''); const given = String(headers['x-sandbox-signature'] ?? '');
      const expected = sign(ts, rawBody);
      if (!ts || Math.abs(clock.nowMs() - Number(ts) * 1000) > 300_000 || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return null;
      try { const b = JSON.parse(rawBody); return { gatewayRef: String(b.gatewayRef), outcome: b.status === 'succeeded' ? 'succeeded' : 'failed', amountMinor: Number(b.amountMinor), reason: b.reason ?? null }; } catch { return null; }
    },
    sign,
  });

  const publicPayment = (p) => ({ id: p.id, invoiceId: p.invoice_id, kind: p.kind, method: p.method, gateway: p.gateway, amountMinor: p.amount_minor, currency: p.currency, status: p.status, failureReason: p.failure_reason, reference: p.reference, note: p.note, createdAt: p.created_at, settledAt: p.settled_at });
  const ownerEmails = (businessId) => services.members.listForBusiness(businessId, { role: 'business_owner' }).map((m) => m.email).filter(Boolean);
  const balanceOf = (businessId) => wallet.find((e) => e.business_id === businessId).reduce((s, e) => s + e.amount_minor, 0);

  const service = {
    registerGateway(gateway) { gateways.set(gateway.key, gateway); },
    /** Sign a sandbox callback body. Used by tests and by local work to play the gateway; the sandbox gateway is never available in staging or production. */
    signSandbox: (timestamp, rawBody) => sign(timestamp, rawBody),
    gateways: () => [...gateways.values()].map((g) => ({ key: g.key, label: g.label, live: g.live, available: g.live || !config.strict })),
    publicPayment,
    list: (businessId) => payments.find((p) => p.business_id === businessId).reverse().sort((a, b) => b.created_at.localeCompare(a.created_at)).map(publicPayment),
    /** @param {any} [options] */
    listAll: ({ status } = {}) => payments.find((p) => !status || p.status === status).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200).map((p) => ({ ...publicPayment(p), businessId: p.business_id, businessName: services.businesses.get(p.business_id)?.name ?? null })),

    // ---- wallet ----------------------------------------------------------------------------------------------------------
    balance: balanceOf,
    walletEntries: (businessId, limit = 100) => wallet.find((e) => e.business_id === businessId).reverse().sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit)
      .map((e) => ({ id: e.id, kind: e.kind, amountMinor: e.amount_minor, balanceAfterMinor: e.balance_after_minor, referenceType: e.reference_type, referenceId: e.reference_id, note: e.note, createdAt: e.created_at })),

    /** Add a signed amount to the wallet. The same kind and reference is written once. Runs inside the caller's transaction. */
    credit({ businessId, kind, amountMinor, referenceType = null, referenceId = null, note = null, actor = null }) {
      if (referenceType && referenceId) {
        const same = wallet.findOne((e) => e.business_id === businessId && e.kind === kind && e.reference_type === referenceType && e.reference_id === referenceId);
        if (same) return same;
      }
      const balance = balanceOf(businessId);
      if (balance + amountMinor < 0) throw new AppError('PAYMENT_REQUIRED', 'The wallet balance is not enough', { details: { balanceMinor: balance, requiredMinor: -amountMinor } });
      return wallet.insert({ id: newId(), business_id: businessId, kind, amount_minor: amountMinor, balance_after_minor: balance + amountMinor, currency: 'BDT', reference_type: referenceType, reference_id: referenceId, note: note ? String(note).slice(0, 200) : null, created_by: actor?.id ?? null, created_at: now() });
    },

    /** Pay open invoices of a wallet-mode subscription from the balance, oldest first. Runs inside the caller's transaction. */
    async autoPayFromWallet(businessId) {
      const sub = parts.subscriptions.row(businessId);
      if (!sub || sub.billing_mode !== 'wallet') return 0;
      let paid = 0;
      for (const inv of parts.invoices.openOf(businessId)) {
        const due = inv.total_minor - inv.paid_minor;
        const pay = Math.min(due, balanceOf(businessId));
        if (pay <= 0) break;
        service.credit({ businessId, kind: 'invoice_charge', amountMinor: -pay, referenceType: 'invoice', referenceId: `${inv.id}:${inv.paid_minor}`, note: `Invoice ${inv.number}` });
        payments.insert({ id: newId(), business_id: businessId, invoice_id: inv.id, kind: 'invoice', method: 'wallet', gateway: null, gateway_ref: null, amount_minor: pay, currency: 'BDT', status: 'succeeded', failure_reason: null, idempotency_key: null, reference: null, note: null, recorded_by: null, created_at: now(), updated_at: now(), settled_at: now() });
        await parts.invoices.applyPayment(inv.id, pay);
        counter.inc({ method: 'wallet', result: 'succeeded' }); paid += pay;
      }
      return paid;
    },

    async payInvoiceFromWallet({ businessId, invoiceId, actor }) {
      return db.transaction(async () => {
        const inv = parts.invoices.get(businessId, invoiceId);
        if (!inv) throw new AppError('NOT_FOUND', 'Invoice not found');
        if (inv.status !== 'open') throw new AppError('CONFLICT', 'This invoice is not open');
        const due = inv.total_minor - inv.paid_minor;
        if (balanceOf(businessId) < due) throw new AppError('PAYMENT_REQUIRED', 'The wallet balance is not enough to pay this invoice', { details: { balanceMinor: balanceOf(businessId), requiredMinor: due } });
        service.credit({ businessId, kind: 'invoice_charge', amountMinor: -due, referenceType: 'invoice', referenceId: `${inv.id}:${inv.paid_minor}`, note: `Invoice ${inv.number}`, actor });
        const row = payments.insert({ id: newId(), business_id: businessId, invoice_id: inv.id, kind: 'invoice', method: 'wallet', gateway: null, gateway_ref: null, amount_minor: due, currency: 'BDT', status: 'succeeded', failure_reason: null, idempotency_key: null, reference: null, note: null, recorded_by: actor.id, created_at: now(), updated_at: now(), settled_at: now() });
        await parts.invoices.applyPayment(inv.id, due);
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'billing.invoice.paid_from_wallet', targetType: 'invoice', targetId: inv.id, metadata: { amountMinor: due } });
        counter.inc({ method: 'wallet', result: 'succeeded' });
        return publicPayment(row);
      });
    },

    // ---- gateway checkout ------------------------------------------------------------------------------------------------
    async startCheckout({ businessId, kind, invoiceId = null, amountMinor, gatewayKey = 'sandbox', idempotencyKey = null, actor }) {
      const gw = gateways.get(gatewayKey);
      if (!gw) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'gateway', message: 'is not installed' }] });
      if (!gw.live && config.strict) throw new AppError('SERVICE_UNAVAILABLE', 'No live payment gateway is connected yet. Ask the platform to record a manual payment.');
      return db.transaction(async () => {
        if (idempotencyKey) { const same = payments.findOne((p) => p.business_id === businessId && p.idempotency_key === idempotencyKey); if (same) return { payment: publicPayment(same), checkoutUrl: same.status === 'pending' ? `${config.publicUrl.replace(/\/$/, '')}/#/pay/sandbox/${same.id}` : null }; }
        let amount = amountMinor;
        if (kind === 'invoice') {
          const inv = parts.invoices.get(businessId, invoiceId);
          if (!inv) throw new AppError('NOT_FOUND', 'Invoice not found');
          if (inv.status !== 'open') throw new AppError('CONFLICT', 'This invoice is not open');
          amount = inv.total_minor - inv.paid_minor;
        } else if (!(Number.isInteger(amount) && amount >= BILLING_DEFAULTS.minTopupMinor && amount <= BILLING_DEFAULTS.maxTopupMinor)) {
          throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'amountMinor', message: `must be between ${BILLING_DEFAULTS.minTopupMinor} and ${BILLING_DEFAULTS.maxTopupMinor} (BDT ${BILLING_DEFAULTS.minTopupMinor / 100} to ${BILLING_DEFAULTS.maxTopupMinor / 100})` }] });
        }
        const id = newId(); const stamp = now();
        const checkout = await gw.createCheckout({ paymentId: id, amountMinor: amount, currency: 'BDT' });
        const row = payments.insert({ id, business_id: businessId, invoice_id: kind === 'invoice' ? invoiceId : null, kind, method: 'gateway', gateway: gw.key, gateway_ref: checkout.gatewayRef, amount_minor: amount, currency: 'BDT', status: 'pending', failure_reason: null, idempotency_key: idempotencyKey, reference: null, note: null, recorded_by: actor.id, created_at: stamp, updated_at: stamp, settled_at: null });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'billing.payment.started', targetType: 'payment', targetId: id, metadata: { kind, amountMinor: amount, gateway: gw.key } });
        return { payment: publicPayment(row), checkoutUrl: checkout.checkoutUrl };
      });
    },

    /** Settle a payment once. A second callback for the same payment changes nothing. */
    async settle({ paymentId, outcome, reason = null }) {
      return db.transaction(async () => {
        const p = payments.get(paymentId);
        if (!p) throw new AppError('NOT_FOUND', 'Payment not found');
        if (p.status !== 'pending') return { payment: publicPayment(p), changed: false };
        if (outcome !== 'succeeded') {
          const row = payments.update(p.id, { status: 'failed', failure_reason: reason ?? 'declined', updated_at: now(), settled_at: now() });
          counter.inc({ method: p.method, result: 'failed' });
          return { payment: publicPayment(row), changed: true };
        }
        const row = payments.update(p.id, { status: 'succeeded', updated_at: now(), settled_at: now() });
        await service._credit(row);
        counter.inc({ method: p.method, result: 'succeeded' });
        return { payment: publicPayment(row), changed: true };
      });
    },

    /** What a succeeded payment does: closes an invoice, or tops up the wallet and pays what is open. */
    async _credit(p) {
      const businessId = p.business_id;
      if (p.kind === 'invoice') await parts.invoices.applyPayment(p.invoice_id, p.amount_minor);
      else {
        service.credit({ businessId, kind: 'topup', amountMinor: p.amount_minor, referenceType: 'payment', referenceId: p.id, note: p.method === 'manual' ? 'Manual payment' : 'Top-up', actor: null });
        await service.autoPayFromWallet(businessId);
        await parts.subscriptions.afterWalletChange(businessId);
      }
      for (const to of ownerEmails(businessId)) await services.mail.send({ to, kind: 'payment_received', businessId, subject: 'Payment received', body: `We received BDT ${(p.amount_minor / 100).toFixed(2)} for ${services.businesses.get(businessId).name}. Thank you.` });
      await services.notifications.notify({ businessId, kind: 'payment_received', severity: 'info', title: 'Payment received', body: `BDT ${(p.amount_minor / 100).toFixed(2)} was added to your account.`, link: '#/billing/payments', roles: ['business_owner', 'business_admin'], sourceType: 'payment', sourceRef: p.id });
    },

    /** The dashboard's sandbox payment page: pretend to be the gateway. Never available when a live gateway is required. */
    async sandboxComplete({ businessId, paymentId, outcome, actor }) {
      const p = payments.get(paymentId);
      if (!p || p.business_id !== businessId) throw new AppError('NOT_FOUND', 'Payment not found');
      if (p.gateway !== 'sandbox' || config.strict) throw new AppError('NOT_FOUND');
      const out = await service.settle({ paymentId, outcome, reason: outcome === 'succeeded' ? null : 'declined_in_sandbox' });
      await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'billing.payment.sandbox_completed', targetType: 'payment', targetId: paymentId, metadata: { outcome } });
      return out;
    },

    /** Public callback from a gateway: verified with the gateway's own rule, then settled once. */
    async handleCallback({ gateway, headers, rawBody }) {
      const gw = gateways.get(gateway);
      if (!gw) throw new AppError('NOT_FOUND');
      const event = gw.verifyCallback({ headers, rawBody });
      if (!event) { counter.inc({ method: 'gateway', result: 'rejected' }); throw new AppError('FORBIDDEN', 'The callback could not be verified'); }
      const p = payments.findOne((x) => x.gateway === gateway && x.gateway_ref === event.gatewayRef);
      if (!p) throw new AppError('NOT_FOUND', 'Unknown payment');
      if (event.outcome === 'succeeded' && event.amountMinor !== p.amount_minor) throw new AppError('CONFLICT', 'The paid amount does not match the payment');
      return service.settle({ paymentId: p.id, outcome: event.outcome, reason: event.reason });
    },

    /** A payment a platform administrator received outside the gateway (bank transfer, mobile wallet) and records by hand. */
    async recordManual({ businessId, kind, invoiceId = null, amountMinor, reference, note = null, actor }) {
      return db.transaction(async () => {
        const key = `manual:${reference}`;
        const same = payments.findOne((p) => p.business_id === businessId && p.idempotency_key === key);
        if (same) throw new AppError('CONFLICT', 'A payment with this reference was already recorded for this workspace');
        let amount = amountMinor;
        if (kind === 'invoice') {
          const inv = parts.invoices.get(businessId, invoiceId);
          if (!inv) throw new AppError('NOT_FOUND', 'Invoice not found');
          if (inv.status !== 'open') throw new AppError('CONFLICT', 'This invoice is not open');
          amount = Math.min(amountMinor, inv.total_minor - inv.paid_minor);
        }
        const stamp = now();
        const row = payments.insert({ id: newId(), business_id: businessId, invoice_id: kind === 'invoice' ? invoiceId : null, kind, method: 'manual', gateway: null, gateway_ref: null, amount_minor: amount, currency: 'BDT', status: 'succeeded', failure_reason: null, idempotency_key: key, reference, note, recorded_by: actor.id, created_at: stamp, updated_at: stamp, settled_at: stamp });
        await service._credit(row);
        counter.inc({ method: 'manual', result: 'succeeded' });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'admin.payment.recorded', targetType: 'payment', targetId: row.id, metadata: { kind, amountMinor: amount, reference } });
        return publicPayment(row);
      });
    },

    /** A correction by a platform administrator: a credit or a debit with a reason. */
    async adjustWallet({ businessId, amountMinor, note, actor }) {
      return db.transaction(async () => {
        const entry = service.credit({ businessId, kind: 'adjustment', amountMinor, referenceType: 'adjustment', referenceId: newId(), note, actor });
        if (amountMinor > 0) { await service.autoPayFromWallet(businessId); await parts.subscriptions.afterWalletChange(businessId); }
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'admin.wallet.adjusted', targetType: 'wallet', targetId: businessId, metadata: { amountMinor, note } });
        return { balanceMinor: entry.balance_after_minor };
      });
    },
  };
  return service;
}
