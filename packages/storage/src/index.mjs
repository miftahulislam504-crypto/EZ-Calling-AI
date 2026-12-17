import fs from 'node:fs';
import path from 'node:path';

// ObjectStore port (plan section 7.2: S3-compatible object storage for audio and exports).
//   put(key, buffer, { contentType }) -> void     get(key) -> { buffer, contentType } | null     delete(key)     exists(key)     ping()
// Keys are opaque, validated, and never become public URLs: audio that may hold personal data is served only through short-lived signed links.

export class StorageDriverUnavailableError extends Error {
  constructor(message, options) { super(message, options); this.name = 'StorageDriverUnavailableError'; }
}

const KEY = /^[a-z0-9][a-z0-9/_.-]{0,200}$/;
const checkKey = (key) => { if (!KEY.test(key) || key.includes('..') || key.includes('//')) throw new Error(`invalid storage key: ${key}`); };

export function createMemoryObjectStore() {
  const objects = new Map();
  return {
    driver: 'memory',
    async put(key, buffer, { contentType = 'application/octet-stream' } = {}) { checkKey(key); objects.set(key, { buffer: Buffer.from(buffer), contentType }); },
    async get(key) { checkKey(key); const o = objects.get(key); return o ? { buffer: Buffer.from(o.buffer), contentType: o.contentType } : null; },
    async delete(key) { checkKey(key); objects.delete(key); },
    async exists(key) { checkKey(key); return objects.has(key); },
    async ping() { /* always available */ },
  };
}

/** Files on local disk with owner-only permissions. Suitable for one host; use the S3 driver when the API and workers run on different hosts. */
export function createLocalObjectStore({ dir }) {
  const root = path.resolve(dir);
  const fileFor = (key) => { checkKey(key); const full = path.resolve(root, key); if (!full.startsWith(`${root}${path.sep}`)) throw new Error('storage key escapes the storage directory'); return full; };
  return {
    driver: 'local',
    async put(key, buffer, { contentType = 'application/octet-stream' } = {}) {
      const file = fileFor(key);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, buffer, { mode: 0o600 });
      fs.writeFileSync(`${file}.type`, contentType, { mode: 0o600 });
      fs.renameSync(tmp, file);
    },
    async get(key) {
      const file = fileFor(key);
      if (!fs.existsSync(file)) return null;
      return { buffer: fs.readFileSync(file), contentType: fs.existsSync(`${file}.type`) ? fs.readFileSync(`${file}.type`, 'utf8') : 'application/octet-stream' };
    },
    async delete(key) { const file = fileFor(key); fs.rmSync(file, { force: true }); fs.rmSync(`${file}.type`, { force: true }); },
    async exists(key) { return fs.existsSync(fileFor(key)); },
    async ping() { fs.mkdirSync(root, { recursive: true, mode: 0o700 }); fs.accessSync(root, fs.constants.W_OK); },
  };
}

/** S3-compatible driver. NOT VERIFIED: the build environment had no network access to install an S3 client or reach a bucket. */
export async function createS3ObjectStore() {
  throw new StorageDriverUnavailableError('STORAGE_DRIVER=s3 is not available in this build: it needs an S3 client and network access to build and test (see docs/phase-3/README.md, open items).');
}

/** @param {{ driver: string, dir?: string }} config */
export async function createObjectStore(config) {
  if (config.driver === 'memory') return createMemoryObjectStore();
  if (config.driver === 's3') return createS3ObjectStore();
  return createLocalObjectStore({ dir: config.dir ?? './data/objects' });
}
