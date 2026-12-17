import { ERROR_CODES, PRODUCT_NAME, toJsonSchema } from '../../common/platform.mjs';
import { VERSION } from '../../common/version.mjs';

/**
 * What the developer portal reads. The API description is built from the live route table, so the portal can never describe an endpoint that does
 * not exist or leave out one that does. The default scope is the part a connecting website uses (API key routes); `all` adds the dashboard routes.
 */
export function createDeveloperService(core) {
  const cache = new Map();

  const describe = (route) => {
    const path = route.path.replace(/:(\w+)/g, '{$1}');
    const keyed = route.auth === 'apikey';
    return [path, route.method.toLowerCase(), {
      summary: route.summary, tags: route.tags,
      authentication: keyed ? 'API key (Authorization: Bearer vap_test_... or vap_live_...)' : route.auth === 'public' ? 'None' : 'Signed-in session (dashboard)',
      ...(keyed ? { scope: route.scope, idempotency: !['GET', 'HEAD'].includes(route.method) } : {}),
      ...(route.permission || route.platformPermission ? { permission: route.permission ?? route.platformPermission } : {}),
      parameters: [
        ...route.names.map((name) => ({ name, in: 'path', required: true, type: 'string' })),
        ...(route.query ? Object.entries(route.query.shape).map(([name, s]) => ({ name, in: 'query', required: !s.optional, type: s.kind })) : []),
      ],
      ...(route.requestSchema ?? route.body ? { requestBody: route.requestSchema ?? toJsonSchema(route.body) } : {}),
    }];
  };

  const service = {
    openapi(scope = 'integration') {
      if (cache.has(scope)) return cache.get(scope);
      const routes = core.router.list().filter((r) => scope === 'all' || r.auth === 'apikey' || r.tags?.includes('Public'));
      const paths = {};
      for (const r of routes) { const [path, method, op] = describe(r); (paths[path] ??= {})[method] = op; }
      const doc = {
        title: `${PRODUCT_NAME} API`, version: VERSION, scope, baseUrl: '/api/v1',
        errors: Object.fromEntries(Object.entries(ERROR_CODES).map(([code, e]) => [code, { status: e.status, title: e.title }])),
        paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b))),
      };
      cache.set(scope, doc);
      return doc;
    },
  };
  return service;
}
