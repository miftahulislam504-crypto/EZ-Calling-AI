import { createBillingSettings } from './billing.settings.mjs';
import { createPlansService } from './billing.plans.mjs';
import { createPaymentsService } from './billing.payments.mjs';
import { createInvoicesService } from './billing.invoices.mjs';
import { createMeterService } from './billing.meter.mjs';
import { createSubscriptionsService } from './billing.subscriptions.mjs';
import { createEntitlementsService } from './billing.entitlements.mjs';
import { createCycleService } from './billing.cycle.mjs';
import { billingAdminRoutes, billingRoutes } from './billing.routes.mjs';

/**
 * Phase 7 billing: the plan catalog, one subscription per workspace, the usage ledger, invoices, payments and the prepaid wallet, and the gates that
 * keep a workspace inside its plan. Other modules call only the small facade on `services.billing` (the gates and the workspace-created hook).
 */
export function createBillingModule(core) {
  const parts = {};
  parts.settings = createBillingSettings(core);
  parts.plans = createPlansService(core);
  parts.payments = createPaymentsService(core, parts);
  parts.invoices = createInvoicesService(core, parts);
  parts.meter = createMeterService(core, parts);
  parts.subscriptions = createSubscriptionsService(core, parts);
  parts.entitlements = createEntitlementsService(core, parts);
  parts.cycle = createCycleService(core, parts);
  core.services.billing = {
    ...parts,
    mode: () => core.config.saas.mode,
    seed: () => parts.plans.seed(),
    ensure: (businessId) => parts.subscriptions.ensure(businessId),
    onWorkspaceCreated: (input) => parts.subscriptions.onWorkspaceCreated(input),
    checkCall: (input) => parts.entitlements.checkCall(input),
    checkMessage: (input) => parts.entitlements.checkMessage(input),
    assertLimit: (businessId, key, adding) => parts.entitlements.assertLimit(businessId, key, adding),
    assertFeature: (businessId, feature) => parts.entitlements.assertFeature(businessId, feature),
    assertLiveAllowed: (businessId, what) => parts.entitlements.assertLiveAllowed(businessId, what),
    start: () => parts.cycle.start(),
  };
  return { name: 'billing', routes: [...billingRoutes(core), ...billingAdminRoutes(core)] };
}
