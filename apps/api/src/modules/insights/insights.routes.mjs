import { ANOMALY_STATUSES, EXPERIMENT_LIMITS, EXPERIMENT_WINNERS, GROUP_RULE_FIELDS, GROUP_RULE_OPS, INSIGHT_LIMITS, INSIGHT_WINDOWS, SENSITIVITY_LEVELS, v } from '../../common/platform.mjs';

export function insightsRoutes({ services }) {
  const { insights } = services;
  const env = v.oneOf(['test', 'live']);
  const base = { environment: v.optional(env), days: v.optional(v.integer({ min: 1, max: INSIGHT_LIMITS.maxDays })) };
  const q = v.object(base);
  const tags = ['Insights'];
  const read = (path, summary, fn, extra = {}, permission = 'analytics.read') => ({
    method: 'GET', path: `/businesses/:businessId/insights/${path}`, summary, tags, permission, query: extra.query ?? q,
    async handler({ tenant, query }) { return { body: await fn(tenant.businessId, query) }; },
  });
  const rule = v.object({ field: v.oneOf(GROUP_RULE_FIELDS), op: v.oneOf(GROUP_RULE_OPS), value: v.string({ min: 1, max: INSIGHT_LIMITS.maxRuleValueLength }) });

  return [
    read('overview', 'The front page of the insight views: funnel, return on calling, anomalies, experiments and forecast warnings', (b, query) => insights.overview(b, query)),
    read('funnel', 'Order confirmation funnel from order received to confirmed, with where orders drop out', (b, query) => insights.funnel(b, query), { query: v.object({ ...base, purpose: v.optional(v.oneOf(['order_confirmation', 'workflow_call', 'all'])) }) }),
    read('products', 'Call outcomes by product and by product group', (b, query) => insights.products(b, query)),
    read('contact-time', 'Answer and confirmation rates by weekday and hour, within the allowed hours', (b, query) => insights.contactTime(b, query)),
    read('segments', 'Performance of every saved customer segment against the whole', (b, query) => insights.segments(b, query)),
    read('retries', 'Retry effectiveness: what each attempt number and each retry gap adds, and what it costs', (b, query) => insights.retries(b, query)),
    read('roi', 'Confirmed order value against calling cost, only where the revenue data can be trusted', (b, query) => insights.roi(b, query)),
    read('agents', 'Agent resolution metrics: transfers taken, how calls were closed, calls still without an outcome', (b, query) => insights.agents(b, query), {}, 'contactcenter.read'),
    read('workflow-comparison', 'Two workflows side by side with a significance test', (b, query) => insights.workflowComparison(b, query), { query: v.object({ ...base, a: v.uuid(), b: v.uuid() }) }),
    read('recommendations', 'Advice on best time to call, retry gap and number of attempts, built after the contact policy. Nothing is applied', (b, query) => insights.recommendations(b, query), { query: v.object({ ...base, segmentId: v.optional(v.uuid()) }) }),
    read('forecast', 'Call volume, line capacity and spend for the next days', (b, query) => insights.forecast(b, query), { query: v.object({ environment: v.optional(env) }) }),

    // ---- Anomalies
    read('anomalies', 'Unusual call failure, answer, cost and spend readings', (b, query) => insights.anomalies.list(b, query), { query: v.object({ environment: v.optional(env), status: v.optional(v.oneOf(ANOMALY_STATUSES)) }) }),
    {
      method: 'POST', path: '/businesses/:businessId/insights/anomalies/scan', summary: 'Run an anomaly scan now', tags, permission: 'insights.manage', body: v.object({ environment: v.optional(env) }),
      async handler({ tenant, body }) { return { body: await insights.anomalies.scan({ businessId: tenant.businessId, environment: body.environment ?? 'live' }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/insights/anomalies/:anomalyId/acknowledge', summary: 'Acknowledge an anomaly: someone is looking', tags, permission: 'insights.manage', body: v.object({ note: v.optional(v.string({ max: 300 })) }),
      async handler({ auth, tenant, params, body }) { return { body: { anomaly: await insights.anomalies.acknowledge({ businessId: tenant.businessId, actorUser: auth.user, id: params.anomalyId, note: body.note }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/insights/anomalies/:anomalyId/resolve', summary: 'Close an anomaly', tags, permission: 'insights.manage', body: v.object({ note: v.optional(v.string({ max: 300 })) }),
      async handler({ auth, tenant, params, body }) { return { body: { anomaly: await insights.anomalies.resolve({ businessId: tenant.businessId, actorUser: auth.user, id: params.anomalyId, note: body.note }) } }; },
    },

    // ---- Script experiments
    read('experiments', 'Voice script experiments with their results', (b, query) => ({ ...insights.experiments.list(b, query), slots: insights.experiments.slots, limits: insights.experiments.limits }), { query: v.object({ environment: v.optional(env) }) }),
    {
      method: 'POST', path: '/businesses/:businessId/insights/experiments', summary: 'Create an experiment that compares two versions of one prompt', tags, permission: 'insights.manage',
      body: v.object({
        environment: env, name: v.string({ min: 3, max: 80 }), slot: v.string({ min: 2, max: 40 }), language: v.optional(v.oneOf(['bn'])), campaignId: v.optional(v.uuid()), controlScriptId: v.optional(v.uuid()), challengerScriptId: v.uuid(),
        splitPercent: v.optional(v.integer({ min: EXPERIMENT_LIMITS.splitPercent.min, max: EXPERIMENT_LIMITS.splitPercent.max })), targetPerArm: v.optional(v.integer({ min: EXPERIMENT_LIMITS.targetPerArm.min, max: EXPERIMENT_LIMITS.targetPerArm.max })), note: v.optional(v.string({ max: EXPERIMENT_LIMITS.noteLength })),
      }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { experiment: await insights.experiments.create({ businessId: tenant.businessId, actorUser: auth.user, input: body }) } }; },
    },
    { method: 'GET', path: '/businesses/:businessId/insights/experiments/:experimentId', summary: 'One experiment with its results', tags, permission: 'analytics.read', async handler({ tenant, params }) { return { body: { experiment: insights.experiments.get(tenant.businessId, params.experimentId) } }; } },
    { method: 'POST', path: '/businesses/:businessId/insights/experiments/:experimentId/start', summary: 'Start or resume an experiment', tags, permission: 'insights.manage', async handler({ auth, tenant, params }) { return { body: { experiment: await insights.experiments.start({ businessId: tenant.businessId, actorUser: auth.user, id: params.experimentId }) } }; } },
    { method: 'POST', path: '/businesses/:businessId/insights/experiments/:experimentId/pause', summary: 'Pause an experiment: new calls use the published wording', tags, permission: 'insights.manage', async handler({ auth, tenant, params }) { return { body: { experiment: await insights.experiments.pause({ businessId: tenant.businessId, actorUser: auth.user, id: params.experimentId }) } }; } },
    {
      method: 'POST', path: '/businesses/:businessId/insights/experiments/:experimentId/conclude', summary: 'End an experiment and record which version is better, or neither', tags, permission: 'insights.manage', body: v.object({ winner: v.oneOf(EXPERIMENT_WINNERS), note: v.optional(v.string({ max: EXPERIMENT_LIMITS.noteLength })) }),
      async handler({ auth, tenant, params, body }) { return { body: { experiment: await insights.experiments.conclude({ businessId: tenant.businessId, actorUser: auth.user, id: params.experimentId, ...body }) } }; },
    },
    { method: 'POST', path: '/businesses/:businessId/insights/experiments/:experimentId/promote', summary: 'Publish the winning new version through Voice Studio', tags, permission: 'insights.manage', async handler({ auth, tenant, params }) { return { body: await insights.experiments.promote({ businessId: tenant.businessId, actorUser: auth.user, id: params.experimentId }) }; } },
    { method: 'DELETE', path: '/businesses/:businessId/insights/experiments/:experimentId', summary: 'Delete an experiment that is not running', tags, permission: 'insights.manage', async handler({ auth, tenant, params }) { return { body: await insights.experiments.remove({ businessId: tenant.businessId, actorUser: auth.user, id: params.experimentId }) }; } },

    // ---- Product groups and settings
    read('product-groups', 'Product groups used to cut results by category', (b) => insights.groups.list(b), { query: v.object({}) }),
    {
      method: 'POST', path: '/businesses/:businessId/insights/product-groups', summary: 'Create a product group from rules on item SKU or name', tags, permission: 'insights.manage',
      body: v.object({ name: v.string({ min: 2, max: INSIGHT_LIMITS.maxNameLength }), rules: v.array(rule, { min: 1, max: INSIGHT_LIMITS.maxRulesPerGroup }) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { group: await insights.groups.create({ businessId: tenant.businessId, actorUser: auth.user, ...body }) } }; },
    },
    {
      method: 'PATCH', path: '/businesses/:businessId/insights/product-groups/:groupId', summary: 'Rename a product group or change its rules', tags, permission: 'insights.manage',
      body: v.object({ name: v.optional(v.string({ min: 2, max: INSIGHT_LIMITS.maxNameLength })), rules: v.optional(v.array(rule, { min: 1, max: INSIGHT_LIMITS.maxRulesPerGroup })) }),
      async handler({ auth, tenant, params, body }) { return { body: { group: await insights.groups.update({ businessId: tenant.businessId, actorUser: auth.user, id: params.groupId, ...body }) } }; },
    },
    { method: 'DELETE', path: '/businesses/:businessId/insights/product-groups/:groupId', summary: 'Remove a product group', tags, permission: 'insights.manage', async handler({ auth, tenant, params }) { return { body: await insights.groups.remove({ businessId: tenant.businessId, actorUser: auth.user, id: params.groupId }) }; } },
    read('settings', 'Anomaly sensitivity and the minimum data advice needs', (b) => ({ settings: insights.settings.get(b), windows: INSIGHT_WINDOWS, levels: SENSITIVITY_LEVELS }), { query: v.object({}) }),
    {
      method: 'PUT', path: '/businesses/:businessId/insights/settings', summary: 'Change anomaly sensitivity and the minimum data advice needs', tags, permission: 'insights.manage',
      body: v.object({ sensitivity: v.optional(v.oneOf(SENSITIVITY_LEVELS)), anomalyScanEnabled: v.optional(v.boolean()), notifyOnAnomaly: v.optional(v.boolean()), minSampleBestTime: v.optional(v.integer({ min: 10, max: 500 })), minSampleRetryGap: v.optional(v.integer({ min: 5, max: 200 })) }),
      async handler({ auth, tenant, body }) { return { body: { settings: await insights.settings.update({ businessId: tenant.businessId, actorUser: auth.user, patch: body }) } }; },
    },
  ];
}
