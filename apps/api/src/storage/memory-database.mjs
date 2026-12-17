import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../common/platform.mjs';
import { TABLES } from './schema.mjs';

/**
 * Database port implemented in memory with optional atomic JSON snapshots (STORE_DRIVER=memory|file).
 * It exists for local development and tests. PostgreSQL via Prisma is the production store and must
 * implement the same port (see docs/architecture.md); production start refuses this driver.
 *
 * Guarantees: serialised transactions with rollback, unique constraints, append-only tables,
 * and a mandatory business_id on tenant-owned tables.
 */
export function createMemoryDatabase({ dataDir = null, persist = false } = {}) {
  /** @type {Map<string, Map<string, any>>} */
  let tables = new Map(Object.keys(TABLES).map((name) => [name, new Map()]));
  const txStore = new AsyncLocalStorage();
  let queue = Promise.resolve();
  let writeTimer = null;
  let dirty = false;
  const file = dataDir ? path.join(dataDir, 'store.json') : null;

  if (persist && file && fs.existsSync(file)) {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const name of Object.keys(TABLES)) tables.set(name, new Map(Object.entries(saved.tables?.[name] ?? {})));
  }

  const keyOf = (table, row) => (table === 'user_mfa' ? row.user_id : row.id);

  function checkUnique(table, rows, candidate, selfKey) {
    for (const cols of TABLES[table].unique) {
      for (const [key, other] of rows) {
        if (key === selfKey) continue;
        if (cols.every((c) => other[c] !== null && other[c] !== undefined && other[c] === candidate[c])) {
          throw new AppError('CONFLICT', 'A record with the same unique value already exists', { details: { table, fields: cols } });
        }
      }
    }
  }

  function collection(table) {
    const def = TABLES[table];
    const rows = () => tables.get(table);
    return {
      get: (id) => { const row = rows().get(id); return row ? structuredClone(row) : null; },
      find: (predicate = () => true) => [...rows().values()].filter(predicate).map((r) => structuredClone(r)),
      findOne: (predicate) => { for (const row of rows().values()) if (predicate(row)) return structuredClone(row); return null; },
      count: (predicate = () => true) => [...rows().values()].filter(predicate).length,
      insert(row) {
        if (!txStore.getStore()) throw new Error(`writes to ${table} must run inside db.transaction()`);
        const missing = def.columns.filter((c) => !(c in row));
        if (missing.length) throw new Error(`${table}: missing columns ${missing.join(', ')}`);
        const extra = Object.keys(row).filter((c) => !def.columns.includes(c));
        if (extra.length) throw new Error(`${table}: unknown columns ${extra.join(', ')}`);
        if (def.tenantOwned && !row.business_id) throw new Error(`${table}: business_id is required for tenant-owned rows`);
        checkUnique(table, rows(), row, null);
        rows().set(keyOf(table, row), structuredClone(row));
        return structuredClone(row);
      },
      update(id, patch) {
        if (!txStore.getStore()) throw new Error(`writes to ${table} must run inside db.transaction()`);
        if (def.appendOnly) throw new Error(`${table} is append-only`);
        const current = rows().get(id);
        if (!current) return null;
        if ('business_id' in patch && patch.business_id !== current.business_id) throw new Error(`${table}: business_id is immutable`);
        const extra = Object.keys(patch).filter((c) => !def.columns.includes(c));
        if (extra.length) throw new Error(`${table}: unknown columns ${extra.join(', ')}`);
        const next = { ...current, ...patch };
        checkUnique(table, rows(), next, id);
        rows().set(id, next);
        return structuredClone(next);
      },
      delete(id) {
        if (!txStore.getStore()) throw new Error(`writes to ${table} must run inside db.transaction()`);
        if (def.appendOnly) throw new Error(`${table} is append-only`);
        return rows().delete(id);
      },
    };
  }

  const cache = new Map();
  const db = {
    driver: persist ? 'file' : 'memory',
    table(name) {
      if (!TABLES[name]) throw new Error(`unknown table ${name}`);
      if (!cache.has(name)) cache.set(name, collection(name));
      return cache.get(name);
    },

    /** Run `fn` atomically. Transactions are serialised; any throw rolls every change back. Nested calls join the outer one. */
    transaction(fn) {
      if (txStore.getStore()) return fn();
      const run = async () => {
        const snapshot = new Map([...tables].map(([name, rows]) => [name, new Map([...rows].map(([k, v]) => [k, structuredClone(v)]))]));
        try {
          const result = await txStore.run({ active: true }, fn);
          markDirty();
          return result;
        } catch (error) {
          tables = snapshot; // rollback
          cache.clear();
          throw error;
        }
      };
      const next = queue.then(run, run);
      queue = next.catch(() => {});
      return next;
    },

    async ping() { if (!tables.get('users')) throw new Error('store unavailable'); },

    /** Test helper: bypass constraints to simulate tampering (never used by application code). */
    unsafeTamper(table, id, patch) { Object.assign(tables.get(table).get(id), patch); },

    async flush() {
      if (!persist || !file || !dirty) return;
      clearTimeout(writeTimer); writeTimer = null; dirty = false;
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const payload = { version: 1, tables: Object.fromEntries([...tables].map(([n, rows]) => [n, Object.fromEntries(rows)])) };
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
      fs.renameSync(tmp, file); // atomic replace
    },

    async close() { await queue; await db.flush(); },
  };

  function markDirty() {
    if (!persist) return;
    dirty = true;
    if (!writeTimer) { writeTimer = setTimeout(() => { void db.flush(); }, 250); writeTimer.unref?.(); }
  }
  return db;
}

/** Factory honouring STORE_DRIVER. The postgres driver is intentionally not available in this build. */
export function createDatabase(storeConfig) {
  if (storeConfig.driver === 'postgres') {
    throw new Error('STORE_DRIVER=postgres is not available in this build: the Prisma/PostgreSQL adapter needs network access to install dependencies (see docs/phase-1/README.md, open items).');
  }
  return createMemoryDatabase({ dataDir: storeConfig.dataDir, persist: storeConfig.driver === 'file' });
}
