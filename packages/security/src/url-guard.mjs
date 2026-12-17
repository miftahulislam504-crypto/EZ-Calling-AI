import net from 'node:net';

// Outbound URL policy for webhooks (plan section 15.1). A customer-controlled URL is a server-side request forgery risk,
// so the destination is checked when it is saved and again when each request connects (see safe-http.mjs).

/** @param {string} ip */
export function isPrivateAddress(ip) {
  const family = net.isIP(ip);
  if (family === 4) {
    const [a, b, c] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 0 && c === 0) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPrivateAddress(mapped[1]);
    return lower === '::' || lower === '::1' || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith('ff') || lower.startsWith('64:ff9b');
  }
  return true; // not an IP address: treat as unsafe
}

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/i;

/**
 * @param {string} raw
 * @param {{ allowHttp?: boolean, allowPrivate?: boolean }} [policy]
 * @returns {{ ok: true, url: URL } | { ok: false, reason: string }}
 */
export function checkWebhookUrl(raw, { allowHttp = false, allowPrivate = false } = {}) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return { ok: false, reason: 'The URL is required and must be at most 2048 characters' };
  let url;
  try { url = new URL(raw.trim()); } catch { return { ok: false, reason: 'The URL is not valid' }; }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) return { ok: false, reason: 'The URL must use https' };
  if (url.username || url.password) return { ok: false, reason: 'The URL must not contain a username or password' };
  if (url.hash) return { ok: false, reason: 'The URL must not contain a fragment' };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate) {
    if (net.isIP(host) && isPrivateAddress(host)) return { ok: false, reason: 'The URL points to a private or reserved address' };
    if (!net.isIP(host) && LOCAL_NAMES.test(host)) return { ok: false, reason: 'The URL points to a local host name' };
    if (!net.isIP(host) && !host.includes('.')) return { ok: false, reason: 'The URL must use a public host name' };
  }
  return { ok: true, url };
}
