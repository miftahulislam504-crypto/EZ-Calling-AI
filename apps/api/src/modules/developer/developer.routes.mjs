import { API_CHANGELOG, API_VERSIONING_POLICY, SDKS, SDK_FEATURES, SDK_POLICY, SDK_PREVIEW_NOTE, v } from '../../common/platform.mjs';
import { VERSION } from '../../common/version.mjs';

export function developerRoutes({ services }) {
  return [
    { method: 'GET', path: '/public/openapi.json', summary: 'API description built from the live routes (integration routes by default)', tags: ['Public'], auth: 'public', rateLimit: 'apikey',
      query: v.object({ scope: v.optional(v.oneOf(['integration', 'all'])) }),
      async handler({ query }) { return { body: services.developer.openapi(query.scope ?? 'integration'), headers: { 'cache-control': 'public, max-age=60' } }; } },
    { method: 'GET', path: '/public/changelog', summary: 'API changelog and versioning policy', tags: ['Public'], auth: 'public', rateLimit: 'apikey',
      async handler() { return { body: { current: VERSION, entries: API_CHANGELOG, policy: API_VERSIONING_POLICY }, headers: { 'cache-control': 'public, max-age=300' } }; } },
    { method: 'GET', path: '/public/sdks', summary: 'The public API SDKs: languages, versions, installation and what they do', tags: ['Public'], auth: 'public', rateLimit: 'apikey',
      async handler() { return { body: { apiVersion: 'v1', note: SDK_PREVIEW_NOTE, items: SDKS, features: SDK_FEATURES, policy: SDK_POLICY }, headers: { 'cache-control': 'public, max-age=300' } }; } },
    { method: 'GET', path: '/public/plans', summary: 'Plans and prices', tags: ['Public'], auth: 'public', rateLimit: 'apikey',
      async handler() { return { body: { items: services.billing.plans.catalog({ includeTrial: true }), currency: 'BDT', tax: services.billing.settings.get() }, headers: { 'cache-control': 'public, max-age=60' } }; } },
  ];
}
