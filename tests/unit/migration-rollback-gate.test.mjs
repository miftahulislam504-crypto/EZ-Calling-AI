import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { breakingStatements, checkMigrations } from '../../scripts/check-migrations.mjs';

// Rollback safety (plan section 18 "Rollback plan"): the release before a migration must keep working against the migrated database.

test('statements that break the previous release are recognised', () => {
  assert.deepEqual(breakingStatements('ALTER TABLE orders RENAME COLUMN phone TO customer_phone;'), ['rename']);
  assert.deepEqual(breakingStatements('ALTER TABLE orders RENAME TO purchases;'), ['rename']);
  assert.deepEqual(breakingStatements('ALTER TABLE orders ALTER COLUMN note SET NOT NULL;'), ['set not null']);
  assert.deepEqual(breakingStatements('ALTER TABLE orders ALTER COLUMN total TYPE bigint;'), ['type change']);
  assert.deepEqual(breakingStatements('ALTER TABLE orders ADD COLUMN channel text NOT NULL;'), ['new NOT NULL column without a default']);
});

test('safe statements are not flagged', () => {
  assert.deepEqual(breakingStatements("ALTER TABLE orders ADD COLUMN channel text NOT NULL DEFAULT 'web';"), []);
  assert.deepEqual(breakingStatements('ALTER TABLE orders ADD COLUMN note text;'), []);
  assert.deepEqual(breakingStatements('CREATE TABLE things (id uuid NOT NULL);'), []);
  assert.deepEqual(breakingStatements('-- ALTER TABLE orders RENAME TO purchases;\nSELECT 1;'), [], 'comments are ignored');
});

test('the gate refuses a breaking migration unless the reason is written down', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vap-gate-'));
  const make = (sql) => {
    fs.rmSync(path.join(root, 'migrations'), { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'migrations/0001_a'), { recursive: true });
    fs.writeFileSync(path.join(root, 'migrations/migration_lock.toml'), 'provider = "postgresql"\n');
    fs.writeFileSync(path.join(root, 'migrations/0001_a/migration.sql'), sql);
    return checkMigrations(root);
  };
  try {
    const problems = make('ALTER TABLE orders RENAME COLUMN phone TO customer_phone;');
    assert.equal(problems.length, 1); assert.match(problems[0], /would break the previous release/); assert.match(problems[0], /expand and contract/);
    assert.deepEqual(make('-- allow-breaking: old release is gone, see ticket 12\nALTER TABLE orders RENAME COLUMN phone TO customer_phone;'), []);
    assert.deepEqual(make('CREATE TABLE a (id uuid NOT NULL);'), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('every migration shipped so far already passes the rollback rule without an exception', () => {
  for (const name of fs.readdirSync('prisma/migrations').filter((n) => /^\d{4}_/.test(n))) {
    const sql = fs.readFileSync(path.join('prisma/migrations', name, 'migration.sql'), 'utf8');
    assert.deepEqual(breakingStatements(sql), [], name);
  }
});
