import { createSandboxAdapter } from './adapters/sandbox.mjs';

/**
 * Adapter registry. A live telephony provider is added here as one more entry (one file implementing the adapter contract).
 * No live adapter ships yet: the provider is chosen by the Phase 0 real-network test, which needs the owner's action.
 */
export const PROVIDER_KINDS = Object.freeze({
  sandbox: Object.freeze({ key: 'sandbox', label: 'Sandbox (simulated, no real calls)', environments: Object.freeze(['test']), create: createSandboxAdapter }),
});

export const listProviderKinds = () => Object.values(PROVIDER_KINDS).map(({ key, label, environments }) => ({ key, label, environments }));
