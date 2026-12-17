import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalObjectStore, createMemoryObjectStore, createObjectStore, StorageDriverUnavailableError } from '../../packages/storage/src/index.mjs';

for (const [name, make] of [['memory', () => createMemoryObjectStore()], ['local disk', () => createLocalObjectStore({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'vap-store-')) })]]) {
  test(`${name} store keeps, returns and removes objects`, async () => {
    const store = make();
    await store.ping();
    assert.equal(await store.get('audio/b1/a.wav'), null);
    await store.put('audio/b1/a.wav', Buffer.from('abc'), { contentType: 'audio/wav' });
    const got = await store.get('audio/b1/a.wav');
    assert.equal(got.buffer.toString(), 'abc'); assert.equal(got.contentType, 'audio/wav');
    assert.equal(await store.exists('audio/b1/a.wav'), true);
    await store.delete('audio/b1/a.wav');
    assert.equal(await store.exists('audio/b1/a.wav'), false);
  });

  test(`${name} store refuses keys that could escape its folder`, async () => {
    const store = make();
    for (const key of ['../etc/passwd', '/abs', 'a//b', 'a/../b', 'A/UPPER', '']) await assert.rejects(() => store.put(key, Buffer.from('x')), /invalid storage key/, key);
  });
}

test('the S3 driver is refused with a clear message until it can be built and tested', async () => {
  await assert.rejects(() => createObjectStore({ driver: 's3' }), StorageDriverUnavailableError);
});

test('local files are owner-only', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vap-store-'));
  const store = createLocalObjectStore({ dir });
  await store.put('audio/x/y.wav', Buffer.from('1'));
  assert.equal(fs.statSync(path.join(dir, 'audio/x/y.wav')).mode & 0o077, 0);
});
