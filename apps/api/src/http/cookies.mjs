export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const name = part.slice(0, i).trim();
    if (name && !(name in out)) { try { out[name] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore malformed */ } }
  }
  return out;
}

/** @param {string} name @param {string} value @param {{ maxAgeSeconds?: number, secure?: boolean, httpOnly?: boolean, sameSite?: string, path?: string }} [options] */
export function serializeCookie(name, value, options = {}) {
  const { maxAgeSeconds, secure = false, httpOnly = true, sameSite = 'Lax', path = '/' } = options;
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSite}`];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (maxAgeSeconds !== undefined) parts.push(`Max-Age=${maxAgeSeconds}`);
  return parts.join('; ');
}
