// Backup, verification and restore for the file store and the local object store (plan sections 15.1 "Backup encryption", 16.3 "Backup restore drills", 18 "Automated database backups, Restore test").
// Dependency-free. A backup is a folder with an encrypted copy of every data file and a manifest that records what it should contain.
//
// Scope: the build environment has no PostgreSQL, so this library covers the file store (STORE_DRIVER=file) and the local object store. The PostgreSQL
// procedure (pg_dump, pg_restore, the same checks afterwards) is in docs/phase-4/restore-drill.md and is NOT verified here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TABLES } from '../../../apps/api/src/storage/schema.mjs';

export const BACKUP_FORMAT = 1;
const MANIFEST = 'manifest.json';
const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

/** BACKUP_KEY is 32 random bytes, base64. Two independent keys are derived from it: one encrypts, one signs the manifest. */
export function deriveKeys(base64Key) {
  if (!base64Key) return null;
  const raw = Buffer.from(String(base64Key), 'base64');
  if (raw.length !== 32) throw new Error('BACKUP_KEY must be 32 random bytes encoded as base64 (generate one with: openssl rand -base64 32)');
  const derive = (info) => Buffer.from(crypto.hkdfSync('sha256', raw, Buffer.alloc(0), info, 32));
  return { enc: derive('vap-backup-encrypt-v1'), mac: derive('vap-backup-manifest-v1') };
}

const encrypt = (key, plain) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
};
const decrypt = (key, stored) => {
  if (stored.length < 28) throw new Error('file is too short to be encrypted data');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, stored.subarray(0, 12));
  decipher.setAuthTag(stored.subarray(12, 28));
  return Buffer.concat([decipher.update(stored.subarray(28)), decipher.final()]);
};

const canonical = (manifest) => JSON.stringify({ ...manifest, mac: undefined });
const macOf = (key, manifest) => crypto.createHmac('sha256', key).update(canonical(manifest)).digest('hex');

/** Every data file below `root`, as paths relative to it. Temporary files from an interrupted write are skipped. */
export function listDataFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && !entry.name.endsWith('.tmp')) out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  if (fs.existsSync(root)) walk(root);
  return out.sort();
}

/** What a store snapshot contains: rows per table and the head of every audit chain. */
export function summariseStore(storeJson) {
  const saved = JSON.parse(storeJson);
  const tables = {};
  for (const name of Object.keys(TABLES)) tables[name] = Object.keys(saved.tables?.[name] ?? {}).length;
  const heads = {};
  for (const row of Object.values(saved.tables?.audit_logs ?? {})) {
    if (!heads[row.chain] || row.seq > heads[row.chain].seq) heads[row.chain] = { seq: row.seq, hash: row.hash };
  }
  const unknownTables = Object.keys(saved.tables ?? {}).filter((n) => !TABLES[n]);
  const missingBusiness = [];
  for (const [name, def] of Object.entries(TABLES)) {
    if (!def.tenantOwned) continue;
    const missing = Object.values(saved.tables?.[name] ?? {}).filter((r) => !r.business_id).length;
    if (missing) missingBusiness.push({ table: name, rows: missing });
  }
  return { tables, auditHeads: heads, unknownTables, missingBusiness, saved };
}

const stamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

/**
 * Copy the data folder into a new backup folder. `store.json` is replaced atomically by the application, so a copy is always a complete snapshot.
 * The manifest is written last: a folder without a manifest is an interrupted backup and is ignored.
 */
export function createBackup({ dataDir, backupDir, key = null, now = new Date(), appVersion = 'unknown' }) {
  const storeFile = path.join(dataDir, 'store.json');
  if (!fs.existsSync(storeFile)) throw new Error(`no store.json in ${dataDir}: nothing to back up`);
  const keys = deriveKeys(key);
  const dir = path.join(backupDir, `backup-${stamp(now)}`);
  if (fs.existsSync(dir)) throw new Error(`backup ${path.basename(dir)} already exists`);
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true, mode: 0o700 });

  const files = [];
  let summary = null;
  for (const rel of listDataFiles(dataDir)) {
    const plain = fs.readFileSync(path.join(dataDir, rel));
    if (rel === 'store.json') summary = summariseStore(plain.toString('utf8'));
    const stored = keys ? encrypt(keys.enc, plain) : plain;
    const storedName = keys ? `${rel}.enc` : rel;
    const target = path.join(dir, 'files', storedName);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, stored, { mode: 0o600 });
    files.push({ path: rel, stored: storedName, plainBytes: plain.length, storedBytes: stored.length, sha256: sha256(stored) });
  }
  const manifest = {
    format: BACKUP_FORMAT, createdAt: now.toISOString(), appVersion, encrypted: Boolean(keys), cipher: keys ? 'aes-256-gcm' : null,
    files, tables: summary.tables, auditHeads: summary.auditHeads, mac: null,
  };
  if (keys) manifest.mac = macOf(keys.mac, manifest);
  const tmp = path.join(dir, `${MANIFEST}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, path.join(dir, MANIFEST));
  return { dir, manifest };
}

/** Complete backups in `backupDir`, oldest first. */
export function listBackups(backupDir) {
  if (!fs.existsSync(backupDir)) return [];
  return fs.readdirSync(backupDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^backup-\d{8}T\d{6}Z$/.test(d.name) && fs.existsSync(path.join(backupDir, d.name, MANIFEST)))
    .map((d) => d.name).sort().map((name) => path.join(backupDir, name));
}

/** Check a backup without restoring it: manifest signature, every file's hash, and (when encrypted) that every file decrypts. */
export function verifyBackup({ dir, key = null }) {
  const problems = [];
  let manifest = null;
  try { manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8')); } catch { return { ok: false, problems: ['manifest.json is missing or unreadable'], manifest: null }; }
  if (manifest.format !== BACKUP_FORMAT) problems.push(`unsupported backup format ${manifest.format}`);
  let keys = null;
  if (manifest.encrypted) {
    if (!key) return { ok: false, problems: ['this backup is encrypted: BACKUP_KEY is required'], manifest };
    keys = deriveKeys(key);
    if (!manifest.mac || macOf(keys.mac, manifest) !== manifest.mac) return { ok: false, problems: ['manifest signature does not match: wrong key, or the manifest was changed'], manifest };
  } else if (key) problems.push('backup is not encrypted although a key was given');
  const storeEntry = manifest.files?.find((f) => f.path === 'store.json');
  if (!storeEntry) problems.push('store.json is not part of this backup');
  for (const f of manifest.files ?? []) {
    const file = path.join(dir, 'files', f.stored);
    if (!fs.existsSync(file)) { problems.push(`${f.path}: file is missing`); continue; }
    const stored = fs.readFileSync(file);
    if (sha256(stored) !== f.sha256) { problems.push(`${f.path}: content does not match the manifest`); continue; }
    if (keys) { try { decrypt(keys.enc, stored); } catch { problems.push(`${f.path}: does not decrypt with this key`); } }
  }
  return { ok: problems.length === 0, problems, manifest };
}

/** Restore into an empty folder. Refuses a folder that already holds files, so a restore can never overwrite live data by accident. */
export function restoreBackup({ dir, target, key = null }) {
  const check = verifyBackup({ dir, key });
  if (!check.ok) throw new Error(`backup failed verification: ${check.problems.join('; ')}`);
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) throw new Error(`restore target ${target} is not empty: restore into a new folder, check it, then switch over`);
  const keys = deriveKeys(key);
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  let bytes = 0;
  for (const f of check.manifest.files) {
    const stored = fs.readFileSync(path.join(dir, 'files', f.stored));
    const plain = keys ? decrypt(keys.enc, stored) : stored;
    const out = path.join(target, f.path);
    fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
    fs.writeFileSync(out, plain, { mode: 0o600 });
    bytes += plain.length;
  }
  return { files: check.manifest.files.length, bytes, manifest: check.manifest };
}

/** Keep the newest `keepLast` backups and remove the rest. Returns the folders removed. */
export function pruneBackups({ backupDir, keepLast }) {
  if (!Number.isInteger(keepLast) || keepLast < 1) throw new Error('keepLast must be a whole number of at least 1');
  const all = listBackups(backupDir);
  const remove = all.slice(0, Math.max(all.length - keepLast, 0));
  for (const dir of remove) fs.rmSync(dir, { recursive: true, force: true });
  return remove;
}
