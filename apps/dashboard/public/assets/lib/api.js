// Thin API client: same-origin cookies, CSRF header, one error type.
export class ApiError extends Error {
  constructor(status, body) {
    const e = body?.error ?? {};
    super(e.message ?? 'Request failed');
    this.status = status;
    this.code = e.code ?? 'UNKNOWN';
    this.details = e.details;
    this.correlationId = e.correlationId;
  }
  /** Map server validation details to { fieldName: message }. */
  fieldErrors() {
    const out = {};
    if (Array.isArray(this.details)) for (const d of this.details) if (d?.path && !(d.path in out)) out[d.path] = d.message;
    return out;
  }
}

let csrf = null;
const unauthenticatedHandlers = new Set();
export const onUnauthenticated = (fn) => { unauthenticatedHandlers.add(fn); };

async function request(method, path, body) {
  let response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'same-origin',
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(csrf && method !== 'GET' ? { 'x-csrf-token': csrf } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, { error: { code: 'NETWORK', message: 'Cannot reach the server. Check your connection and try again.' } });
  }
  let json = null;
  try { json = await response.json(); } catch { /* empty body */ }
  if (json?.csrfToken) csrf = json.csrfToken;
  if (!response.ok) {
    const error = new ApiError(response.status, json);
    if (error.code === 'UNAUTHENTICATED') for (const fn of unauthenticatedHandlers) fn();
    throw error;
  }
  return json;
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body = {}) => request('POST', path, body),
  patch: (path, body) => request('PATCH', path, body),
  put: (path, body) => request('PUT', path, body),
  del: (path) => request('DELETE', path),
  clearCsrf() { csrf = null; },
};

export async function rawGet(path) {
  const response = await fetch(path, { credentials: 'same-origin' });
  return { ok: response.ok, status: response.status, json: await response.json().catch(() => null) };
}
