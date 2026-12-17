import { API_PREFIX } from '../common/platform.mjs';

/**
 * @typedef {Object} Route
 * @property {'GET'|'POST'|'PATCH'|'PUT'|'DELETE'} method
 * @property {string} path               path below /api/v1 (or absolute when raw)
 * @property {string} summary
 * @property {string[]} tags
 * @property {'public'|'session'|'apikey'} [auth]   default 'session'; 'apikey' routes authenticate with a bearer API key and declare a scope
 * @property {string} [permission]        business permission; requires a :businessId path parameter
 * @property {string} [platformPermission]
 * @property {string} [scope]            API key scope required by an 'apikey' route
 * @property {any} [requestSchema]        JSON Schema documented for routes that validate their own body
 * @property {'default'|'auth'|'apikey'} [rateLimit]
 * @property {boolean} [raw]              mounted without the /api/v1 prefix (health and metrics)
 * @property {boolean} [allowPasswordChangePending]
 * @property {any} [body]
 * @property {any} [query]
 * @property {(ctx: any) => Promise<{ status?: number, body?: any, headers?: Record<string,string>, cookies?: string[], raw?: string, contentType?: string }>} handler
 */

function compile(pattern) {
  const names = [];
  const source = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:([A-Za-z][A-Za-z0-9]*)/g, (_, name) => { names.push(name); return '([^/]+)'; });
  return { regex: new RegExp(`^${source}/?$`), names };
}

export function createRouter() {
  /** @type {Array<Route & { fullPath: string, regex: RegExp, names: string[] }>} */
  const routes = [];
  return {
    add(route) {
      const fullPath = route.raw ? route.path : `${API_PREFIX}${route.path}`;
      const { regex, names } = compile(fullPath);
      const hasBusiness = names.includes('businessId');
      // Startup invariants: tenant routes always declare a permission; permissioned routes cannot be public.
      if (hasBusiness && !route.permission) throw new Error(`route ${route.method} ${fullPath} has :businessId but no permission`);
      if (route.permission && !hasBusiness) throw new Error(`route ${route.method} ${fullPath} declares a business permission without :businessId`);
      if ((route.permission || route.platformPermission) && route.auth === 'public') throw new Error(`route ${route.method} ${fullPath} cannot be public and permissioned`);
      if (route.auth === 'apikey') {
        if (!route.scope) throw new Error(`route ${route.method} ${fullPath} uses an API key but declares no scope`);
        if (hasBusiness || route.permission || route.platformPermission) throw new Error(`route ${route.method} ${fullPath} cannot mix API key authentication with session permissions`);
      } else if (route.scope) throw new Error(`route ${route.method} ${fullPath} declares a scope without API key authentication`);
      if (routes.some((r) => r.method === route.method && r.fullPath === fullPath)) throw new Error(`duplicate route ${route.method} ${fullPath}`);
      routes.push({ auth: 'session', rateLimit: route.auth === 'apikey' ? 'apikey' : 'default', ...route, fullPath, regex, names });
    },
    /** @returns {{ route?: any, params?: Record<string,string>, methodNotAllowed?: boolean }} */
    match(method, pathname) {
      let pathMatched = false;
      for (const route of routes) {
        const m = route.regex.exec(pathname);
        if (!m) continue;
        pathMatched = true;
        if (route.method !== method) continue;
        /** @type {Record<string, string>} */
        const params = {};
        route.names.forEach((n, i) => { try { params[n] = decodeURIComponent(m[i + 1]); } catch { params[n] = m[i + 1]; } });
        return { route, params };
      }
      return { methodNotAllowed: pathMatched };
    },
    list: () => routes,
  };
}
