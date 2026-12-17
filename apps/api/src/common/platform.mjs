// Single place where the API reaches into shared packages (relative paths work without `npm install`;
// with workspaces installed these become `@vap/*` imports). Modules import from here, never from packages directly.
export * from '../../../../packages/contracts/src/index.mjs';
export * from '../../../../packages/security/src/index.mjs';
export * from '../../../../packages/observability/src/index.mjs';
export * from '../../../../packages/validation/src/index.mjs';
export { loadConfig, ConfigError } from '../../../../packages/config/src/index.mjs';
export { createQueue, createMemoryQueue } from '../../../../packages/queue/src/index.mjs';
export { createObjectStore, createMemoryObjectStore, StorageDriverUnavailableError } from '../../../../packages/storage/src/index.mjs';
export {
  CAPABILITY_KEYS, agentFeaturesOf, PROVIDER_KINDS, ProviderError, ProviderTimeoutError, SANDBOX_SCENARIOS, SANDBOX_SCENARIO_HELP, SANDBOX_VOICES, assertProviderAdapter, checkInstructions, checkNormalizedEvent,
  listProviderKinds, scenarioForPhone, speechInputOf, supportsAll as supportsAllCapabilities,
} from '../../../../packages/provider-sdk/src/index.mjs';
// Phase 5: the workflow engine is pure (no I/O). Names are listed so a clash with another package shows up here, not in a module.
export {
  CALL_PRIORITIES, CONDITION_FIELDS, EXECUTION_TERMINAL, NODE_TYPES, OPERATORS, SCHEDULE_MODES, TRIGGER_TYPES, VARIABLE_HELP, WORKFLOW_LIMITS, WORKFLOW_PURPOSES, WORKFLOW_SCHEMA_VERSION, WORKFLOW_TEMPLATES, WORKFLOW_VARIABLES,
  advance, autoLayout, checkTemplateText, describeRule, emptyDefinition, evaluateRule, explore, initialState, renderText, semanticHash, simulate, templateByKey, validateDefinition, validateRule,
} from '../../../../packages/workflow-engine/src/index.mjs';
// Phase 6: the AI voice agent's pure code (Bangla text, guardrails, tool allowlist, sandbox models, retrieval, evaluation, streaming model). One namespace, because its names are generic.
export * as aiAgent from '../../../../packages/ai-agent/src/index.mjs';
// Phase 8 part 2: the connector kit is pure (inbound checks, field mapping, outbound templates, starter profiles). One namespace, because its names are generic.
export * as connectorKit from '../../../../packages/connector-kit/src/index.mjs';
