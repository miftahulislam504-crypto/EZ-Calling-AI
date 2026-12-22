import { AppError, LANGUAGE_CODES, LANGUAGE_LIMITS, v } from '../../common/platform.mjs';

export function languagesRoutes({ services }) {
  const { languages } = services;
  return [
    {
      method: 'GET', path: '/businesses/:businessId/languages', summary: 'Languages of the workspace: which are enabled, the default, and the review state of each regional variety', tags: ['Languages'], permission: 'voice.read',
      async handler({ tenant }) { return { body: languages.get(tenant.businessId) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/languages/coverage', summary: 'Spoken boxes of workflows that have no wording in an enabled language', tags: ['Languages'], permission: 'workflows.read',
      async handler({ tenant }) { return { body: languages.coverage(tenant.businessId) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/languages/explain', summary: 'Which language a call to a customer who speaks the given language would use, in test and in live', tags: ['Languages'], permission: 'voice.read',
      query: v.object({ language: v.oneOf(LANGUAGE_CODES) }),
      async handler({ tenant, query }) { return { body: languages.explain({ businessId: tenant.businessId, language: query.language }) }; },
    },
    {
      method: 'PUT', path: '/businesses/:businessId/languages/default', summary: 'Choose the default language of the workspace', tags: ['Languages'], permission: 'languages.manage',
      body: v.object({ language: v.oneOf(LANGUAGE_CODES) }),
      async handler({ auth, tenant, body }) { return { body: await languages.setDefault({ businessId: tenant.businessId, actorUser: auth.user, code: body.language }) }; },
    },
    {
      method: 'PUT', path: '/businesses/:businessId/languages/settings', summary: 'Choose whether calls follow the language of the customer', tags: ['Languages'], permission: 'languages.manage',
      body: v.object({ useCustomerLanguage: v.boolean() }),
      async handler({ auth, tenant, body }) { return { body: await languages.updateSettings({ businessId: tenant.businessId, actorUser: auth.user, useCustomerLanguage: body.useCustomerLanguage }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/languages/:code/enable', summary: 'Enable a language. Its built-in prompt wording is added to Voice Studio', tags: ['Languages'], permission: 'languages.manage',
      async handler({ auth, tenant, params }) { return { body: await languages.enable({ businessId: tenant.businessId, actorUser: auth.user, code: params.code }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/languages/:code/disable', summary: 'Disable a language. Customers who speak it fall back along its chain', tags: ['Languages'], permission: 'languages.manage',
      async handler({ auth, tenant, params }) { return { body: await languages.disable({ businessId: tenant.businessId, actorUser: auth.user, code: params.code }) }; },
    },
    {
      method: 'POST', path: '/businesses/:businessId/languages/:code/review', summary: 'Record that a named native speaker has read the wording of a regional variety', tags: ['Languages'], permission: 'languages.manage',
      body: v.object({ reviewerName: v.string({ min: 2, max: LANGUAGE_LIMITS.reviewerNameMax }), note: v.optional(v.string({ max: LANGUAGE_LIMITS.noteMax })), confirmed: v.boolean() }),
      async handler({ auth, tenant, params, body }) {
        if (body.confirmed !== true) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'confirmed', message: 'must be true: confirm that a native speaker has read the wording' }] });
        return { body: await languages.signOff({ businessId: tenant.businessId, actorUser: auth.user, code: params.code, reviewerName: body.reviewerName, note: body.note }) }; },
    },
    {
      method: 'DELETE', path: '/businesses/:businessId/languages/:code/review', summary: 'Withdraw the recorded review of a regional variety', tags: ['Languages'], permission: 'languages.manage',
      async handler({ auth, tenant, params }) { return { body: await languages.revokeReview({ businessId: tenant.businessId, actorUser: auth.user, code: params.code }) }; },
    },
    {
      method: 'GET', path: '/businesses/:businessId/languages/:code/preview', summary: 'The fixed prompts of a language as a call would speak them, with an example order', tags: ['Languages'], permission: 'voice.read',
      async handler({ tenant, params }) { return { body: languages.preview({ businessId: tenant.businessId, code: params.code }) }; },
    },
  ];
}
