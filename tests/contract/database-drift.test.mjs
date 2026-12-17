import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TABLES } from '../../apps/api/src/storage/schema.mjs';
import { checkMigrations } from '../../scripts/check-migrations.mjs';

const prisma = fs.readFileSync('prisma/schema.prisma', 'utf8');
const sql = fs.readdirSync('prisma/migrations', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  .map((name) => fs.readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8')).join('\n');
const SCALARS = new Set(['String', 'Boolean', 'DateTime', 'Int', 'BigInt', 'Json']);

function prismaModels() {
  const models = {};
  for (const m of prisma.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const columns = []; const unique = [];
    for (const line of m[2].split('\n')) {
      const t = line.trim();
      const field = /^(\w+)\s+(\w+)(\[\]|\?)?/.exec(t);
      if (t.startsWith('@@unique')) { unique.push(/\[(.*?)\]/.exec(t)[1].split(',').map((s) => s.trim())); continue; }
      if (!field || t.startsWith('@@') || t.startsWith('//')) continue;
      if (!SCALARS.has(field[2])) continue; // relation field
      columns.push(field[1]);
      if (/@unique\b/.test(t)) unique.push([field[1]]);
      if (/@id\b/.test(t)) unique.push([field[1]]);
    }
    models[m[1]] = { columns, unique };
  }
  return models;
}

function sqlTables() {
  const tables = {};
  for (const m of sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\);/g)) {
    const columns = []; const unique = [];
    for (const raw of m[2].split('\n')) {
      const line = raw.trim().replace(/,$/, '');
      if (!line) continue;
      const constraint = /CONSTRAINT \w+ (UNIQUE|PRIMARY KEY) \((.*?)\)/.exec(line);
      if (constraint) { unique.push(constraint[2].split(',').map((s) => s.trim())); continue; }
      if (/^CONSTRAINT/.test(line)) continue;
      columns.push(line.split(/\s+/)[0]);
    }
    tables[m[1]] = { columns, unique };
  }
  return tables;
}

const sortedKey = (cols) => [...cols].sort().join('+');

test('every table in schema.mjs exists in the Prisma schema and in the SQL migration, with identical columns', () => {
  const p = prismaModels(); const s = sqlTables();
  assert.deepEqual(Object.keys(p).sort(), Object.keys(TABLES).sort());
  assert.deepEqual(Object.keys(s).sort(), Object.keys(TABLES).sort());
  for (const [name, def] of Object.entries(TABLES)) {
    assert.deepEqual([...p[name].columns].sort(), [...def.columns].sort(), `prisma ${name}`);
    assert.deepEqual([...s[name].columns].sort(), [...def.columns].sort(), `sql ${name}`);
  }
});

test('unique constraints (tenant-scoped where required) match in all three definitions', () => {
  const p = prismaModels(); const s = sqlTables();
  for (const [name, def] of Object.entries(TABLES)) {
    for (const cols of def.unique) {
      assert.ok(p[name].unique.some((u) => sortedKey(u) === sortedKey(cols)), `prisma ${name} unique ${cols}`);
      assert.ok(s[name].unique.some((u) => sortedKey(u) === sortedKey(cols)), `sql ${name} unique ${cols}`);
    }
  }
  assert.ok(TABLES.business_members.unique.some((u) => u.includes('business_id')), 'membership uniqueness must be tenant-scoped');
});

test('tenant-owned tables require business_id in SQL and have row-level security enabled and forced', () => {
  const block = (name) => new RegExp(`CREATE TABLE ${name} \\(([\\s\\S]*?)\\n\\);`).exec(sql)[1];
  for (const [name, def] of Object.entries(TABLES)) {
    if (def.tenantOwned) assert.match(block(name), /business_id uuid NOT NULL/, name);
  }
  const tenantTables = ['audit_logs', ...Object.entries(TABLES).filter(([, def]) => def.tenantOwned).map(([name]) => name)];
  assert.ok(tenantTables.length >= 12, 'Phase 2 tables are tenant-owned');
  for (const table of tenantTables) {
    assert.match(sql, new RegExp(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`));
    assert.match(sql, new RegExp(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`));
    assert.match(sql, new RegExp(`CREATE POLICY \\w+ ON ${table}`));
  }
});

test('audit_logs is append-only in SQL (update, delete and truncate blocked) and the app role cannot update or delete it', () => {
  assert.match(sql, /BEFORE UPDATE OR DELETE ON audit_logs/);
  assert.match(sql, /BEFORE TRUNCATE ON audit_logs/);
  assert.match(sql, /GRANT SELECT, INSERT ON audit_logs TO vap_app/);
  assert.ok(TABLES.audit_logs.appendOnly);
});

test('order_events is append-only in SQL (update, delete and truncate blocked) and the app role cannot update or delete it', () => {
  assert.match(sql, /BEFORE UPDATE OR DELETE ON order_events/);
  assert.match(sql, /BEFORE TRUNCATE ON order_events/);
  assert.match(sql, /GRANT SELECT, INSERT ON order_events TO vap_app/);
  assert.ok(TABLES.order_events.appendOnly);
});

test('every constraint and index name fits the PostgreSQL 63 character limit and is unique', () => {
  const names = [...sql.matchAll(/(?<!DROP )CONSTRAINT (\w+)|CREATE (?:UNIQUE )?INDEX (\w+)|CREATE POLICY (\w+)/g)].map((m) => m[1] ?? m[2] ?? m[3]); // a DROP CONSTRAINT names an old definition, it does not define a new one
  for (const name of names) assert.ok(name.length <= 63, `${name} is ${name.length} characters`);
  assert.equal(new Set(names).size, names.length, 'duplicate constraint, index or policy name');
});

test('worker access to tenant tables is limited to the tables background workers use', () => {
  const workerPolicies = [...sql.matchAll(/CREATE POLICY (\w+)_tenant ON (\w+)[\s\S]*?\);/g)].filter((m) => /app\.worker/.test(m[0])).map((m) => m[2]);
  assert.ok(workerPolicies.includes('outbox_events') && workerPolicies.includes('webhook_deliveries'));
  for (const forbidden of ['websites', 'api_keys', 'business_members', 'users']) assert.ok(!workerPolicies.includes(forbidden), `${forbidden} must not be readable in worker mode`);
});

test('secrets are never stored as plaintext columns', () => {
  for (const [name, def] of Object.entries(TABLES)) {
    for (const col of def.columns) {
      if (/^must_|_at$/.test(col)) continue; // flags and timestamps that merely mention a secret
      if (/secret|token|password|recovery/.test(col)) assert.match(col, /(_sealed|_hash|_hashes)$/, `${name}.${col} must be sealed or hashed`);
    }
  }
});

test('every timestamp column is timestamptz (UTC) in SQL', () => {
  for (const m of sql.matchAll(/^\s+(\w+_at) (\w+)/gm)) assert.match(m[2], /^timestamptz/, m[1]);
});

test('the migration gate passes for the repository migrations and rejects bad sets', () => {
  assert.deepEqual(checkMigrations('prisma'), []);
  const tmp = fs.mkdtempSync('/tmp/mig-');
  fs.mkdirSync(`${tmp}/migrations/0001_a`, { recursive: true });
  fs.mkdirSync(`${tmp}/migrations/0003_c`, { recursive: true });
  fs.writeFileSync(`${tmp}/migrations/0001_a/migration.sql`, 'DROP TABLE x;');
  fs.writeFileSync(`${tmp}/migrations/0003_c/migration.sql`, '-- allow-destructive: removing obsolete table\nDROP TABLE y;');
  const problems = checkMigrations(tmp);
  assert.ok(problems.some((p) => /migration_lock/.test(p)));
  assert.ok(problems.some((p) => /0001_a: destructive/.test(p)));
  assert.ok(problems.some((p) => /0003_c: expected number 0002/.test(p)));
  assert.ok(!problems.some((p) => /0003_c: destructive/.test(p)));
});
