import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isPrivateAddress } from './url-guard.mjs';

/**
 * POST a body to a customer-controlled URL with the protections webhooks need:
 * the connection itself refuses private addresses (closing the gap between checking a host name and connecting to it),
 * redirects are never followed, the response is read only up to a small limit, and the whole call has a deadline.
 *
 * @param {URL} url
 * @param {{ headers: Record<string, string>, body: string, timeoutMs?: number, maxResponseBytes?: number, allowPrivate?: boolean, lookup?: typeof dns.lookup }} options
 * @returns {Promise<{ outcome: 'success' | 'http_error' | 'timeout' | 'network_error' | 'blocked', statusCode: number | null, durationMs: number, excerpt: string | null, error: string | null }>}
 */
export function postWebhook(url, { headers, body, timeoutMs = 10_000, maxResponseBytes = 2048, allowPrivate = false, lookup = dns.lookup }) {
  const started = Date.now();
  const finish = (partial) => ({ statusCode: null, excerpt: null, error: null, ...partial, durationMs: Date.now() - started });

  const guardedLookup = (hostname, options, callback) => {
    lookup(hostname, options, (error, address, family) => {
      if (error) return callback(error);
      const list = Array.isArray(address) ? address : [{ address, family }];
      if (!allowPrivate && list.some((entry) => isPrivateAddress(entry.address))) {
        const blocked = Object.assign(new Error('destination resolves to a private address'), { code: 'EBLOCKED' });
        return callback(blocked);
      }
      return callback(null, address, family);
    });
  };

  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => { if (!settled) { settled = true; clearTimeout(deadline); resolve(finish(result)); } };
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(url, { method: 'POST', headers: { ...headers, 'content-length': Buffer.byteLength(body) }, lookup: guardedLookup, agent: false }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size <= maxResponseBytes) chunks.push(chunk);
        else response.destroy();
      });
      const end = () => {
        const statusCode = response.statusCode ?? 0;
        const excerpt = Buffer.concat(chunks).toString('utf8').replace(/[^\x20-\x7E\n]/g, '').slice(0, 500) || null;
        done({ outcome: statusCode >= 200 && statusCode < 300 ? 'success' : 'http_error', statusCode, excerpt });
      };
      response.on('end', end);
      response.on('close', end);
      response.on('error', () => done({ outcome: 'network_error', error: 'response error' }));
    });
    const deadline = setTimeout(() => { request.destroy(); done({ outcome: 'timeout', error: `no response within ${timeoutMs} ms` }); }, timeoutMs);
    deadline.unref?.();
    request.on('error', (error) => {
      const code = /** @type {any} */ (error).code;
      if (code === 'EBLOCKED') done({ outcome: 'blocked', error: 'The destination resolves to a private or reserved address' });
      else done({ outcome: 'network_error', error: `${code ?? 'connection'} error: ${String(error.message).slice(0, 120)}` });
    });
    request.end(body);
  });
}
