import { LISTING_CATEGORY_IDS, LISTING_KIND_IDS, LISTING_SORTS, LISTING_VISIBILITY, MARKET_LIMITS, LANGUAGE_CODES, REPORT_REASONS, LISTING_STATUSES, WORKFLOW_PURPOSES, v } from '../../common/platform.mjs';

export function marketplaceRoutes({ services }) {
  const m = () => services.marketplace;
  const parameter = v.object({ id: v.string({ min: 2, max: 24 }), label: v.string({ min: 1, max: 60 }), type: v.oneOf(['integer', 'text']), nodeId: v.string({ min: 1, max: 64 }), path: v.string({ min: 1, max: 60 }), min: v.optional(v.integer()), max: v.optional(v.integer()), nodeLabel: v.optional(v.string({ max: 60 })) });
  const source = { kind: v.oneOf(LISTING_KIND_IDS), workflowId: v.optional(v.uuid()), language: v.optional(v.oneOf(LANGUAGE_CODES)), parameters: v.optional(v.array(parameter, { max: MARKET_LIMITS.parameterMax })) };
  const words = { title: v.string({ min: 1, max: 200 }), summary: v.string({ min: 1, max: 400 }), description: v.optional(v.string({ max: 4000 })), category: v.oneOf(LISTING_CATEGORY_IDS), tags: v.array(v.string({ min: 1, max: 40 }), { max: 12 }), changelog: v.optional(v.string({ max: MARKET_LIMITS.changelog.max })) };
  const B = '/businesses/:businessId/marketplace';
  const A = '/admin/marketplace';
  const tag = ['Marketplace']; const adminTag = ['Platform administration'];
  return [
    { method: 'GET', path: B, summary: 'Browse the marketplace: official and community workflows and voice script packs', tags: tag, permission: 'workflows.read',
      query: v.object({ q: v.optional(v.string({ max: 80 })), kind: v.optional(v.oneOf(LISTING_KIND_IDS)), category: v.optional(v.oneOf(LISTING_CATEGORY_IDS)), language: v.optional(v.oneOf(LANGUAGE_CODES)), purpose: v.optional(v.oneOf(WORKFLOW_PURPOSES)), publisher: v.optional(v.oneOf(['official', 'community', 'mine'])), sort: v.optional(v.oneOf(LISTING_SORTS)), limit: v.optional(v.integer({ min: 1, max: MARKET_LIMITS.pageSize.max })), offset: v.optional(v.integer({ min: 0, max: 10000 })) }),
      async handler({ tenant, query }) { return { body: m().browse(tenant.businessId, query) }; } },
    { method: 'GET', path: `${B}/installs`, summary: 'What this workspace installed from the marketplace, with updates available', tags: tag, permission: 'workflows.read', async handler({ tenant }) { return { body: { items: m().installs(tenant.businessId) } }; } },
    { method: 'GET', path: `${B}/mine`, summary: 'Listings this workspace shares', tags: tag, permission: 'marketplace.publish', async handler({ tenant }) { return { body: m().mine(tenant.businessId) }; } },
    { method: 'POST', path: `${B}/check`, summary: 'Check what would be shared without sharing it: private data found and settings that would be removed', tags: tag, permission: 'marketplace.publish',
      body: v.object(source), async handler({ tenant, body }) { return { body: m().check({ businessId: tenant.businessId, ...body }) }; } },
    { method: 'POST', path: `${B}/listings`, summary: 'Share a published workflow or a language of Voice Studio prompts', tags: tag, permission: 'marketplace.publish',
      body: v.object({ ...source, ...words, visibility: v.optional(v.oneOf(LISTING_VISIBILITY)) }),
      async handler({ auth, tenant, body }) { const out = await m().createListing({ businessId: tenant.businessId, actorUser: auth.user, ...body }); return { status: 201, body: out }; } },
    { method: 'GET', path: `${B}/listings/:listingId`, summary: 'One listing: wording, requirements, versions, your installs and review', tags: tag, permission: 'workflows.read',
      query: v.object({ shareCode: v.optional(v.string({ max: 40 })) }), async handler({ tenant, params, query }) { return { body: m().detail(tenant.businessId, params.listingId, query.shareCode) }; } },
    { method: 'GET', path: `${B}/listings/:listingId/reviews`, summary: 'Reviews of a listing', tags: tag, permission: 'workflows.read',
      query: v.object({ limit: v.optional(v.integer({ min: 1, max: 50 })), offset: v.optional(v.integer({ min: 0, max: 10000 })), shareCode: v.optional(v.string({ max: 40 })) }),
      async handler({ tenant, params, query }) { return { body: m().listReviews(tenant.businessId, params.listingId, query) }; } },
    { method: 'POST', path: `${B}/listings/:listingId/install`, summary: 'Install a listing as a draft workflow or draft prompt versions', tags: tag, permission: 'workflows.manage',
      body: v.object({ environment: v.optional(v.oneOf(['test', 'live'])), name: v.optional(v.string({ min: 1, max: 120 })), versionId: v.optional(v.uuid()), shareCode: v.optional(v.string({ max: 40 })), parameters: v.optional(v.jsonObject()) }),
      async handler({ auth, tenant, params, body }) { return { status: 201, body: await m().install({ businessId: tenant.businessId, actorUser: auth.user, listingId: params.listingId, ...body }) }; } },
    { method: 'POST', path: `${B}/installs/:installId/update`, summary: 'Install the newest version next to the earlier copy. The earlier copy is not changed', tags: tag, permission: 'workflows.manage',
      body: v.object({ environment: v.optional(v.oneOf(['test', 'live'])), name: v.optional(v.string({ min: 1, max: 120 })), parameters: v.optional(v.jsonObject()) }),
      async handler({ auth, tenant, params, body }) { return { status: 201, body: await m().update({ businessId: tenant.businessId, actorUser: auth.user, installId: params.installId, ...body }) }; } },
    { method: 'POST', path: `${B}/listings/:listingId/versions`, summary: 'Share a new version of your listing', tags: tag, permission: 'marketplace.publish',
      body: v.object({ workflowId: v.optional(v.uuid()), language: v.optional(v.oneOf(LANGUAGE_CODES)), changelog: v.optional(v.string({ max: MARKET_LIMITS.changelog.max })), parameters: v.optional(v.array(parameter, { max: MARKET_LIMITS.parameterMax })) }),
      async handler({ auth, tenant, params, body }) { return { status: 201, body: await m().addVersion({ businessId: tenant.businessId, actorUser: auth.user, listingId: params.listingId, ...body }) }; } },
    { method: 'POST', path: `${B}/listings/:listingId/delist`, summary: 'Take your listing out of the marketplace. Existing installs are not affected', tags: tag, permission: 'marketplace.publish',
      async handler({ auth, tenant, params }) { return { body: await m().delist({ businessId: tenant.businessId, actorUser: auth.user, listingId: params.listingId }) }; } },
    { method: 'POST', path: `${B}/listings/:listingId/relist`, summary: 'Put your delisted listing back', tags: tag, permission: 'marketplace.publish',
      async handler({ auth, tenant, params }) { return { body: await m().relist({ businessId: tenant.businessId, actorUser: auth.user, listingId: params.listingId }) }; } },
    { method: 'PUT', path: `${B}/listings/:listingId/review`, summary: 'Rate and review a listing you installed', tags: tag, permission: 'workflows.manage',
      body: v.object({ rating: v.integer({ min: 1, max: 5 }), text: v.optional(v.string({ max: MARKET_LIMITS.reviewText.max })) }),
      async handler({ auth, tenant, params, body }) { return { body: await m().review({ businessId: tenant.businessId, actorUser: auth.user, listingId: params.listingId, rating: body.rating, text: body.text }) }; } },
    { method: 'DELETE', path: `${B}/listings/:listingId/review`, summary: 'Remove your review', tags: tag, permission: 'workflows.manage',
      async handler({ auth, tenant, params }) { return { body: await m().removeReview({ businessId: tenant.businessId, actorUser: auth.user, listingId: params.listingId }) }; } },
    { method: 'POST', path: `${B}/listings/:listingId/report`, summary: 'Report a listing to the platform team', tags: tag, permission: 'workflows.manage',
      body: v.object({ reason: v.oneOf(Object.keys(REPORT_REASONS)), detail: v.optional(v.string({ max: MARKET_LIMITS.reportDetail.max })) }),
      async handler({ auth, tenant, params, body }) { return { status: 201, body: await m().report({ businessId: tenant.businessId, actorUser: auth.user, listingId: params.listingId, ...body }) }; } },

    // ---- platform team
    { method: 'GET', path: `${A}/queue`, summary: 'Versions waiting for review, listings hidden by reports and the number of open reports', tags: adminTag, platformPermission: 'platform.marketplace.manage', async handler() { return { body: m().admin.queue() }; } },
    { method: 'GET', path: `${A}/listings`, summary: 'Every listing', tags: adminTag, platformPermission: 'platform.marketplace.manage',
      query: v.object({ status: v.optional(v.oneOf(LISTING_STATUSES)) }), async handler({ query }) { return { body: m().admin.list(query) }; } },
    { method: 'GET', path: `${A}/listings/:listingId`, summary: 'One listing with all versions, reports and reviews', tags: adminTag, platformPermission: 'platform.marketplace.manage', async handler({ params }) { return { body: m().admin.get(params.listingId) }; } },
    { method: 'POST', path: `${A}/listings/:listingId/versions/:versionId/decision`, summary: 'Approve or reject a version', tags: adminTag, platformPermission: 'platform.marketplace.manage',
      body: v.object({ decision: v.oneOf(['approve', 'reject']), note: v.optional(v.string({ max: MARKET_LIMITS.decisionNote.max })) }),
      async handler({ auth, params, body }) { return { body: await m().admin.decide({ actor: auth.user, listingId: params.listingId, versionId: params.versionId, ...body }) }; } },
    { method: 'POST', path: `${A}/listings/:listingId/delist`, summary: 'Delist a listing with a reason the publisher can read', tags: adminTag, platformPermission: 'platform.marketplace.manage',
      body: v.object({ note: v.string({ min: 3, max: MARKET_LIMITS.decisionNote.max }) }), async handler({ auth, params, body }) { return { body: await m().admin.setDelisted({ actor: auth.user, listingId: params.listingId, delist: true, note: body.note }) }; } },
    { method: 'POST', path: `${A}/listings/:listingId/restore`, summary: 'Restore a delisted or hidden listing', tags: adminTag, platformPermission: 'platform.marketplace.manage',
      async handler({ auth, params }) { return { body: await m().admin.setDelisted({ actor: auth.user, listingId: params.listingId, delist: false }) }; } },
    { method: 'POST', path: `${A}/listings/:listingId/feature`, summary: 'Feature or unfeature a published listing', tags: adminTag, platformPermission: 'platform.marketplace.manage',
      body: v.object({ featured: v.boolean() }), async handler({ auth, params, body }) { return { body: await m().admin.feature({ actor: auth.user, listingId: params.listingId, featured: body.featured }) }; } },
    { method: 'POST', path: `${A}/reviews/:reviewId/hide`, summary: 'Hide a review', tags: adminTag, platformPermission: 'platform.marketplace.manage',
      body: v.object({ reason: v.string({ min: 3, max: 300 }) }), async handler({ auth, params, body }) { return { body: await m().admin.hideReview({ actor: auth.user, reviewId: params.reviewId, reason: body.reason }) }; } },
    { method: 'GET', path: `${A}/reports`, summary: 'Reports from workspaces', tags: adminTag, platformPermission: 'platform.marketplace.manage',
      query: v.object({ status: v.optional(v.oneOf(['open', 'dismissed', 'actioned'])) }), async handler({ query }) { return { body: m().admin.reports(query) }; } },
    { method: 'POST', path: `${A}/reports/:reportId/resolve`, summary: 'Dismiss a report or act on it, optionally delisting the listing', tags: adminTag, platformPermission: 'platform.marketplace.manage',
      body: v.object({ resolution: v.oneOf(['dismissed', 'actioned']), note: v.optional(v.string({ max: MARKET_LIMITS.decisionNote.max })), delist: v.optional(v.boolean()) }),
      async handler({ auth, params, body }) { return { body: await m().admin.resolveReport({ actor: auth.user, reportId: params.reportId, ...body }) }; } },
  ];
}
