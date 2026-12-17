import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCaptureServer } from '../../infrastructure/scripts/phase0/webhook-capture-server.mjs';
import { computeSignature } from '../../packages/provider-sdk/src/webhook-signature.mjs';
import { analyzeCaptures, readCaptureFile } from '../../infrastructure/scripts/phase0/analyze-capture.mjs';

async function withServer(options, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vap-capture-'));
  const server = createCaptureServer({ captureDir: dir, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn({ base, dir });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const post = (url, body, headers = {}) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });

test('health endpoint and unknown routes', async () => {
  await withServer({}, async ({ base }) => {
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    assert.equal((await fetch(`${base}/webhook/acme`)).status, 404, 'GET on webhook path');
  });
});

test('records callbacks per provider and redacts credentials', async () => {
  await withServer({}, async ({ base, dir }) => {
    const body = JSON.stringify({ call_id: 'c1', status: 'ringing', timestamp: new Date().toISOString() });
    const res = await post(`${base}/webhook/acme`, body, { authorization: 'Bearer secret' });
    assert.equal(res.status, 200);
    const records = readCaptureFile(path.join(dir, 'acme.jsonl'));
    assert.equal(records.length, 1);
    assert.equal(records[0].rawBody, body);
    assert.equal(records[0].headers.authorization, '[redacted]');
    assert.equal(records[0].signatureValid, null);
    assert.equal(analyzeCaptures(records).calls[0].callId, 'c1');
  });
});

test('rejects invalid signatures with 401 but still records them for analysis', async () => {
  await withServer({ secret: 's3cret' }, async ({ base, dir }) => {
    const body = JSON.stringify({ call_id: 'c2', status: 'completed' });
    const bad = await post(`${base}/webhook/acme`, body, { 'x-signature': 'deadbeef' });
    assert.equal(bad.status, 401);
    const good = await post(`${base}/webhook/acme`, body, { 'x-signature': computeSignature('s3cret', body) });
    assert.equal(good.status, 200);
    const records = readCaptureFile(path.join(dir, 'acme.jsonl'));
    assert.deepEqual(records.map((r) => r.signatureValid), [false, true]);
    assert.equal(analyzeCaptures(records).invalidSignatures, 1);
  });
});

test('timestamp replay protection is enforced when configured', async () => {
  await withServer({ secret: 's3cret', timestampHeader: 'x-timestamp', toleranceSeconds: 300 }, async ({ base }) => {
    const body = '{"call_id":"c3"}';
    const fresh = String(Math.floor(Date.now() / 1000));
    const stale = String(Math.floor(Date.now() / 1000) - 3600);
    const ok = await post(`${base}/webhook/acme`, body, { 'x-timestamp': fresh, 'x-signature': computeSignature('s3cret', body, fresh) });
    assert.equal(ok.status, 200);
    const replay = await post(`${base}/webhook/acme`, body, { 'x-timestamp': stale, 'x-signature': computeSignature('s3cret', body, stale) });
    assert.equal(replay.status, 401);
  });
});

test('forced response status lets testers observe provider retry behaviour', async () => {
  await withServer({ responseStatus: 500 }, async ({ base, dir }) => {
    const res = await post(`${base}/webhook/acme`, '{"call_id":"c4"}');
    assert.equal(res.status, 500);
    assert.equal(readCaptureFile(path.join(dir, 'acme.jsonl')).length, 1);
  });
});

test('oversized payloads are refused', async () => {
  await withServer({}, async ({ base, dir }) => {
    const big = 'x'.repeat(1024 * 1024 + 10);
    let status;
    try {
      status = (await post(`${base}/webhook/acme`, big)).status;
    } catch {
      status = 413; // connection may be reset after the server refuses the body
    }
    assert.equal(status, 413);
    assert.equal(fs.existsSync(path.join(dir, 'acme.jsonl')), false);
  });
});
