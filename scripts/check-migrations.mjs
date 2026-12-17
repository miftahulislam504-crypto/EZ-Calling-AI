#!/usr/bin/env node
// Database migration gate (plan section 18): run in CI before any deployment.
//  - migrations are numbered NNNN_name, contiguous from 0001, each with a non-empty migration.sql
//  - migration_lock.toml exists
//  - destructive statements need an explicit "-- allow-destructive: <reason>" comment in the same file
//  - statements that break the PREVIOUS release (rename, new NOT NULL without a default, type change) need "-- allow-breaking: <reason>".
//    A rollback of the application must keep working against the migrated database for one deploy (docs/deployment-guide.md, docs/runbook.md "Rolling back a release").
import fs from 'node:fs';
import path from 'node:path';

/** Statements that the release before this migration cannot live with. Comments are removed before matching. */
export function breakingStatements(sql) {
  const code = sql.replace(/--.*$/gm, '');
  const found = [];
  if (/\bRENAME\s+(TO|COLUMN|CONSTRAINT)\b/i.test(code)) found.push('rename');
  if (/\bALTER\s+COLUMN\s+\w+\s+SET\s+NOT\s+NULL\b/i.test(code)) found.push('set not null');
  if (/\bALTER\s+COLUMN\s+\w+\s+(SET\s+DATA\s+)?TYPE\b/i.test(code)) found.push('type change');
  for (const m of code.matchAll(/\bALTER\s+TABLE\s+\w+\s+ADD\s+COLUMN\s+[^;]*?(?=;)/gi)) {
    if (/\bNOT\s+NULL\b/i.test(m[0]) && !/\bDEFAULT\b/i.test(m[0])) found.push('new NOT NULL column without a default');
  }
  return found;
}

export function checkMigrations(root = 'prisma') {
  const problems = [];
  const dir = path.join(root, 'migrations');
  if (!fs.existsSync(dir)) return ['prisma/migrations does not exist'];
  if (!fs.existsSync(path.join(dir, 'migration_lock.toml'))) problems.push('migration_lock.toml is missing');
  const names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  if (names.length === 0) problems.push('no migrations found');
  names.forEach((name, i) => {
    const m = /^(\d{4})_[a-z0-9_]+$/.exec(name);
    if (!m) return problems.push(`${name}: name must look like 0001_description`);
    if (Number(m[1]) !== i + 1) problems.push(`${name}: expected number ${String(i + 1).padStart(4, '0')} (migrations must be contiguous)`);
    const file = path.join(dir, name, 'migration.sql');
    if (!fs.existsSync(file)) return problems.push(`${name}: migration.sql is missing`);
    const sql = fs.readFileSync(file, 'utf8');
    if (sql.trim().length === 0) problems.push(`${name}: migration.sql is empty`);
    const destructive = /\b(DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE\s+TABLE|DROP\s+SCHEMA)\b/i.test(sql.replace(/--.*$/gm, ''));
    if (destructive && !/--\s*allow-destructive:\s*\S+/.test(sql)) problems.push(`${name}: destructive statement without "-- allow-destructive: <reason>"`);
    const breaking = breakingStatements(sql);
    if (breaking.length && !/--\s*allow-breaking:\s*\S+/.test(sql)) problems.push(`${name}: ${[...new Set(breaking)].join(', ')} would break the previous release; split it into expand and contract steps, or add "-- allow-breaking: <reason>"`);
  });
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = checkMigrations();
  if (problems.length) { console.error(`Migration gate failed:\n - ${problems.join('\n - ')}`); process.exit(1); }
  console.log('Migration gate passed.');
}
