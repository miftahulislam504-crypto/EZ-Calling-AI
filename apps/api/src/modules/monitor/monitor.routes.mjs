import { v } from '../../common/platform.mjs';

export function monitorRoutes({ services }, { monitor, stream }) {
  const env = v.object({ environment: v.optional(v.oneOf(['test', 'live'])) });
  return [
    {
      method: 'GET', path: '/businesses/:businessId/monitor/live', summary: 'Live monitor: calls in progress, queue, agents, providers, spend and what needs attention', tags: ['Monitor'], permission: 'monitor.read', query: env,
      async handler({ tenant, query }) { return { body: await monitor.snapshot(tenant.businessId, query.environment ?? 'live') }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/monitor/stream', summary: 'Live monitor as a server-sent event stream (one snapshot every few seconds)', tags: ['Monitor'], permission: 'monitor.read', query: env,
      async handler({ auth, tenant, query }) {
        stream.admit(auth.user.id);
        return { stream: ({ res }) => stream.open({ res, auth, tenant, environment: query.environment ?? 'live' }) };
      },
    },
    {
      method: 'GET', path: '/businesses/:businessId/monitor/overview', summary: 'Extra numbers for the Overview page: received, answered, minutes, cost, workflow success, providers, agents', tags: ['Monitor'], permission: 'calls.read', query: env,
      async handler({ tenant, query }) { return { body: monitor.overviewExtras(tenant.businessId, query.environment ?? 'live') }; },
    },

    // ---- failure queue
    {
      method: 'GET', path: '/businesses/:businessId/monitor/failures', summary: 'Failure queue: calls to review, calls held for a long time, blocked calls, overdue callbacks and dead letters', tags: ['Monitor'], permission: 'monitor.read',
      async handler({ tenant }) { return { body: await monitor.failures(tenant.businessId) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/monitor/failures/replay-all', summary: 'Replay every call that is flagged for review', tags: ['Monitor'], permission: 'monitor.control',
      async handler({ auth, tenant }) { return { body: await monitor.replayAll({ businessId: tenant.businessId, actorUser: auth.user }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/monitor/failures/calls/:callId/replay', summary: 'Replay one flagged call (starts a new call for the order)', tags: ['Monitor'], permission: 'monitor.control',
      async handler({ auth, tenant, params }) { return { body: { result: await monitor.replayCall({ businessId: tenant.businessId, callId: params.callId, actorUser: auth.user }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/monitor/failures/calls/:callId/resolve', summary: 'Mark a flagged call as reviewed, with a short note', tags: ['Monitor'], permission: 'monitor.control',
      body: v.object({ note: v.optional(v.string({ max: 300 })) }),
      async handler({ auth, tenant, params, body }) { return { body: { call: await services.calls.resolveReview({ businessId: tenant.businessId, callId: params.callId, actorUser: auth.user, note: body.note }) } }; },
    },

    // ---- operational controls (plan 16.3)
    {
      method: 'POST', path: '/businesses/:businessId/monitor/controls/pause', summary: 'Pause or resume every call of the workspace', tags: ['Monitor'], permission: 'monitor.control',
      body: v.object({ paused: v.boolean(), reason: v.optional(v.string({ max: 200 })) }),
      async handler({ auth, tenant, body }) { return { body: { policy: await monitor.pauseWorkspace({ businessId: tenant.businessId, paused: body.paused, reason: body.reason, actorUser: auth.user }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/monitor/controls/campaigns/:campaignId', summary: 'Pause or resume one campaign', tags: ['Monitor'], permission: 'monitor.control',
      body: v.object({ paused: v.boolean() }),
      async handler({ auth, tenant, params, body }) { return { body: { campaign: await monitor.setCampaignPaused({ businessId: tenant.businessId, campaignId: params.campaignId, paused: body.paused, actorUser: auth.user }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/monitor/controls/providers/:accountId', summary: 'Disable or enable a provider route', tags: ['Monitor'], permission: 'monitor.control',
      body: v.object({ paused: v.boolean() }),
      async handler({ auth, tenant, params, body }) { return { body: { account: await monitor.setProviderPaused({ businessId: tenant.businessId, accountId: params.accountId, paused: body.paused, actorUser: auth.user }) } }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/monitor/controls/drain', summary: 'Cancel every call that is waiting (preview with dryRun first)', tags: ['Monitor'], permission: 'monitor.control',
      body: v.object({ environment: v.oneOf(['test', 'live']), dryRun: v.optional(v.boolean()), reason: v.optional(v.string({ max: 200 })) }),
      async handler({ auth, tenant, body }) { return { body: await monitor.drain({ businessId: tenant.businessId, environment: body.environment, dryRun: body.dryRun ?? false, reason: body.reason ?? 'drained_by_user', actorUser: auth.user }) }; },
    },
  ];
}
