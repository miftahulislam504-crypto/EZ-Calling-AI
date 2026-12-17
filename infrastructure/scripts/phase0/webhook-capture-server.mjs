#!/usr/bin/env node
// Phase 0 webhook capture server.
// Records every provider callback (raw body, headers, arrival time) to JSONL so that delivery
// latency, duplicates and out-of-order behaviour can be measured on real-network test calls.
// Endpoint: POST /webhook/<provider-name>    Health: GET /health

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifySignature } from '../../../packages/provider-sdk/src/webhook-signature.mjs';

const REDACTED_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization']);
const MAX_BODY_BYTES = 1024 * 1024;

export function createCaptureServer({
  captureDir,
  secret,
  signatureHeader = 'x-signature',
  timestampHeader,
  toleranceSeconds,
  rejectInvalid = true,
  responseStatus,
  now = () => new Date(),
}) {
  fs.mkdirSync(captureDir, { recursive: true });
  let seq = 0;

  return http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send = (status, payload) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    if (req.method === 'GET' && url.pathname === '/health') return send(200, { ok: true });

    const match = /^\/webhook\/([A-Za-z0-9_-]{1,64})$/.exec(url.pathname);
    if (req.method !== 'POST' || !match) return send(404, { ok: false, error: 'not_found' });

    const chunks = [];
    let size = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        aborted = true;
        send(413, { ok: false, error: 'payload_too_large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const headers = {};
      for (const [name, value] of Object.entries(req.headers)) {
        headers[name] = REDACTED_HEADERS.has(name) ? '[redacted]' : value;
      }

      let signatureValid = null;
      if (secret) {
        signatureValid = verifySignature({
          secret,
          body: rawBody,
          signature: req.headers[signatureHeader],
          timestamp: timestampHeader ? req.headers[timestampHeader] : undefined,
          toleranceSeconds,
        });
      }

      const provider = match[1];
      const record = {
        seq: ++seq,
        receivedAt: now().toISOString(),
        provider,
        method: req.method,
        path: url.pathname + url.search,
        headers,
        rawBody,
        signatureValid,
      };
      fs.appendFileSync(path.join(captureDir, `${provider}.jsonl`), `${JSON.stringify(record)}\n`);

      if (responseStatus) return send(responseStatus, { ok: false, forced: true });
      if (signatureValid === false && rejectInvalid) return send(401, { ok: false, error: 'invalid_signature' });
      return send(200, { ok: true });
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const env = process.env;
  const server = createCaptureServer({
    captureDir: path.resolve(env.CAPTURE_DIR || './captures'),
    secret: env.CAPTURE_WEBHOOK_SECRET || undefined,
    signatureHeader: (env.CAPTURE_SIGNATURE_HEADER || 'x-signature').toLowerCase(),
    timestampHeader: env.CAPTURE_TIMESTAMP_HEADER ? env.CAPTURE_TIMESTAMP_HEADER.toLowerCase() : undefined,
    toleranceSeconds: env.CAPTURE_TIMESTAMP_HEADER ? Number(env.CAPTURE_TOLERANCE_SECONDS || 300) : undefined,
    responseStatus: env.CAPTURE_RESPONSE_STATUS ? Number(env.CAPTURE_RESPONSE_STATUS) : undefined,
  });
  const port = Number(env.CAPTURE_PORT || 8787);
  server.listen(port, () => {
    console.log(`Webhook capture server listening on port ${port}. POST /webhook/<provider>`);
  });
}
