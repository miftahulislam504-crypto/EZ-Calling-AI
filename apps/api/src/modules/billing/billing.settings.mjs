import { AppError, BILLING_DEFAULTS } from '../../common/platform.mjs';

/** Platform-wide billing settings (tax, payment terms, grace). One row in platform_settings with id "saas". */
export function createBillingSettings(core) {
  const { db, clock } = core;
  const table = db.table('platform_settings');
  const defaults = () => ({ taxRateBps: BILLING_DEFAULTS.taxRateBps, taxLabel: BILLING_DEFAULTS.taxLabel, invoiceDueDays: BILLING_DEFAULTS.invoiceDueDays, graceDays: BILLING_DEFAULTS.graceDays, cancelAfterRestrictedDays: BILLING_DEFAULTS.cancelAfterRestrictedDays, invoiceSeq: 0 });
  const read = () => ({ ...defaults(), ...(table.get('saas')?.value ?? {}) });
  return {
    get: () => { const { invoiceSeq, ...rest } = read(); void invoiceSeq; return rest; },
    async update(patch, actor) {
      for (const [k, [min, max]] of Object.entries({ taxRateBps: [0, 5000], invoiceDueDays: [0, 90], graceDays: [0, 90], cancelAfterRestrictedDays: [7, 730] })) {
        if (patch[k] !== undefined && !(Number.isInteger(patch[k]) && patch[k] >= min && patch[k] <= max)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: k, message: `must be a whole number from ${min} to ${max}` }] });
      }
      return db.transaction(async () => {
        const next = { ...read(), ...patch };
        const stamp = clock.now().toISOString();
        if (table.get('saas')) table.update('saas', { value: next, updated_by: actor.id, updated_at: stamp }); else table.insert({ id: 'saas', value: next, updated_by: actor.id, updated_at: stamp });
        await core.services.audit.record({ actor: { userId: actor.id }, action: 'admin.billing_settings.updated', targetType: 'platform_settings', targetId: 'saas', metadata: patch });
        const { invoiceSeq, ...rest } = next; void invoiceSeq; return rest;
      });
    },
    /** Next invoice number. Runs inside the caller's transaction. */
    nextInvoiceNumber() {
      const current = read();
      const seq = current.invoiceSeq + 1;
      const next = { ...current, invoiceSeq: seq };
      const stamp = clock.now().toISOString();
      if (table.get('saas')) table.update('saas', { value: next, updated_at: stamp }); else table.insert({ id: 'saas', value: next, updated_by: null, updated_at: stamp });
      return `INV-${clock.now().getUTCFullYear()}-${String(seq).padStart(6, '0')}`;
    },
  };
}
