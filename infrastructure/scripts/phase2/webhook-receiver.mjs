// Reference webhook receiver. It shows exactly what a business backend must do with a webhook from EZ Calling AI:
//   1. read the RAW body (do not parse and re-serialise it),
//   2. verify the x-vap-signature header against the raw body with the endpoint's signing secret,
//   3. reject old timestamps (replay protection),
//   4. answer 2xx quickly, and treat the event id as an idempotency key (the same event can arrive more than once).
// The integration tests use this file as the "website" that receives events, so the documented behaviour is the tested behaviour.
//
// Run it:  WEBHOOK_SIGNING_SECRET=whsec_... PORT=4000 node infrastructure/scripts/phase2/webhook-receiver.mjs

import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { verifySignatureHeader } from '../../../packages/security/src/index.mjs';

/**
 * @param {{ secrets?: string[], nowMs?: () => number, toleranceSeconds?: number }} [options]
 */
export function createReceiver({ secrets = [], nowMs = () => Date.now(), toleranceSeconds = 300 } = {}) {
  const received = [];
  const seenEventIds = new Set();
  let signingSecrets = [...secrets];
  /** @type {(call: number, request: any) => { status: number, body?: string, delayMs?: number }} */
  let behavior = () => ({ status: 200 });

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const check = verifySignatureHeader({ header: req.headers['x-vap-signature'], secrets: signingSecrets, body, toleranceSeconds, nowMs: nowMs() });
      let json = null;
      try { json = JSON.parse(body); } catch { /* not JSON */ }
      const entry = { headers: req.headers, body, json, signatureValid: check.valid, signatureReason: check.reason ?? null, duplicate: json?.id ? seenEventIds.has(json.id) : false };
      received.push(entry);
      if (!check.valid) { res.writeHead(400, { 'content-type': 'text/plain' }); res.end('invalid signature'); return; }
      const plan = behavior(received.length, entry);
      if (plan.delayMs) await new Promise((r) => setTimeout(r, plan.delayMs));
      if (json?.id && plan.status < 300) seenEventIds.add(json.id); // mark an event as handled only when it was handled successfully
      res.writeHead(plan.status, { 'content-type': 'text/plain' });
      res.end(plan.body ?? 'ok');
    });
  });

  return {
    received,
    setSecrets: (list) => { signingSecrets = [...list]; },
    setBehavior: (fn) => { behavior = typeof fn === 'function' ? fn : () => fn; },
    async start(port = 0) {
      await new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(undefined)));
      const { port: actual } = /** @type {import('node:net').AddressInfo} */ (server.address());
      return { port: actual, url: `http://127.0.0.1:${actual}/webhooks/voice-automation` };
    },
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve(undefined)); }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const secret = process.env.WEBHOOK_SIGNING_SECRET;
  if (!secret) { console.error('Set WEBHOOK_SIGNING_SECRET to the secret shown when the endpoint was created.'); process.exit(1); }
  const receiver = createReceiver({ secrets: [secret] });
  receiver.start(Number(process.env.PORT ?? 4000)).then(({ url }) => {
    console.log(`Listening on ${url}`);
    const timer = setInterval(() => {
      for (const r of receiver.received.splice(0)) console.log(r.signatureValid ? 'valid  ' : `INVALID (${r.signatureReason})`, r.json?.type ?? '(not json)', r.json?.id ?? '', r.duplicate ? '(duplicate)' : '');
    }, 500);
    timer.unref?.();
  });
}
