#!/usr/bin/env node
// Restore drill (plan sections 16.3 "Backup restore drills", 17.4 "Backup restore verified", 18 "Restore test").
// Takes the newest complete backup, restores it into a scratch folder, and proves the copy is usable:
//   1 the newest backup is found and complete        5 the application starts from the restored copy and answers its readiness probe
//   2 manifest signature and every file hash match   6 every audit chain verifies and ends where the manifest says
//   3 restore into an empty folder                   7 no row points at a record that does not exist
//   4 same tables, same row counts, no row without a workspace
// It never touches the live data folder and never starts workers, so it cannot place a call. The result is written as a report.
//
//   BACKUP_KEY=<base64> node infrastructure/scripts/phase4/restore-drill.mjs --backups ./backups [--report docs/phase-4/restore-drill/report.md] [--target-minutes 15]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../../apps/api/src/app.mjs';
import { loadConfig } from '../../../packages/config/src/index.mjs';
import { TABLES } from '../../../apps/api/src/storage/schema.mjs';
import { listBackups, restoreBackup, summariseStore, verifyBackup } from './backup-lib.mjs';

/** Foreign keys the file store does not enforce, checked here: [table, column, parent table]. */
export const REFERENCES = [
  ['call_attempts', 'call_id', 'calls'], ['call_events', 'call_id', 'calls'], ['agent_transfers', 'call_id', 'calls'], ['agent_transfers', 'attempt_id', 'call_attempts'],
  ['agent_presence', 'agent_id', 'agents'], ['agent_state_events', 'agent_id', 'agents'], ['incident_events', 'incident_id', 'incidents'], ['calls', 'order_id', 'orders'],
  // Phase 6: the AI assistant's records point at calls, agents and each other
  ['ai_conversations', 'call_id', 'calls'], ['ai_conversations', 'agent_id', 'ai_agents'], ['ai_turns', 'conversation_id', 'ai_conversations'], ['ai_tool_calls', 'conversation_id', 'ai_conversations'],
  ['ai_usage_records', 'conversation_id', 'ai_conversations'], ['ai_reviews', 'conversation_id', 'ai_conversations'], ['ai_agent_versions', 'agent_id', 'ai_agents'], ['ai_evaluations', 'agent_id', 'ai_agents'],
];

export async function runRestoreDrill({ backupDir, key = null, scratchDir = null, targetMinutes = 15, now = () => new Date(), keepScratch = false }) {
  const steps = [];
  const scratch = scratchDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'vap-restore-drill-'));
  const startedAt = now();
  const t0 = Date.now();
  let backup = null; let manifest = null; let restored = null;

  const step = async (id, title, fn) => {
    const from = Date.now();
    let ok = false; let detail = '';
    try { const result = await fn(); ok = result.ok; detail = result.detail; } catch (error) { detail = `error: ${error.message}`; }
    steps.push({ id, title, ok, detail, ms: Date.now() - from });
    return ok;
  };

  const go = await step(1, 'Find the newest complete backup', async () => {
    const all = listBackups(backupDir);
    if (!all.length) return { ok: false, detail: `no complete backup in ${backupDir}` };
    backup = all[all.length - 1];
    return { ok: true, detail: `${path.basename(backup)} (${all.length} backup${all.length === 1 ? '' : 's'} on hand)` };
  });

  const clock = Date.now();
  const verified = go && await step(2, 'Check the manifest signature and every file', async () => {
    const check = verifyBackup({ dir: backup, key });
    manifest = check.manifest;
    return { ok: check.ok, detail: check.ok ? `${manifest.files.length} files verified${manifest.encrypted ? ', all decrypt' : ' (backup is not encrypted)'}` : check.problems.join('; ') };
  });

  const done = verified && await step(3, 'Restore into an empty scratch folder', async () => {
    restored = restoreBackup({ dir: backup, target: path.join(scratch, 'data'), key });
    return { ok: true, detail: `${restored.files} files, ${restored.bytes} bytes into ${path.join(scratch, 'data')}` };
  });

  let summary = null;
  const shaped = done && await step(4, 'Same tables, same row counts, every row has a workspace', async () => {
    summary = summariseStore(fs.readFileSync(path.join(scratch, 'data', 'store.json'), 'utf8'));
    const problems = [];
    if (summary.unknownTables.length) problems.push(`tables not in the schema: ${summary.unknownTables.join(', ')}`);
    for (const name of Object.keys(TABLES)) if (summary.tables[name] !== manifest.tables[name]) problems.push(`${name}: ${summary.tables[name]} rows restored, ${manifest.tables[name]} in the manifest`);
    for (const m of summary.missingBusiness) problems.push(`${m.table}: ${m.rows} rows without a workspace`);
    const total = Object.values(summary.tables).reduce((a, b) => a + b, 0);
    return { ok: problems.length === 0, detail: problems.length ? problems.join('; ') : `${Object.keys(TABLES).length} tables, ${total} rows` };
  });

  let app = null;
  let readyMs = null;
  const booted = shaped && await step(5, 'Start the application from the restored copy', async () => {
    const config = loadConfig({
      APP_ENV: 'test', STORE_DRIVER: 'file', DATA_DIR: path.join(scratch, 'data'), RUN_WORKERS_IN_API: 'false', REGISTRATION_MODE: 'closed',
      APP_SECRET_KEY: process.env.APP_SECRET_KEY || Buffer.alloc(32, 9).toString('base64'), REQUIRE_MFA_FOR_PRIVILEGED: 'false', LOG_LEVEL: 'silent',
    });
    app = await createApp(config);
    const { port } = await app.listen(0);
    const res = await fetch(`http://127.0.0.1:${port}/health/ready`);
    readyMs = Date.now() - clock;
    return { ok: res.status === 200, detail: `readiness answered ${res.status}; workers were not started` };
  });

  const chained = booted && await step(6, 'Verify every audit chain and its head', async () => {
    const problems = [];
    const chains = Object.keys(manifest.auditHeads);
    for (const chain of chains) {
      const result = app.core.services.audit.verify(chain === 'platform' ? null : chain);
      const head = summary.auditHeads[chain];
      if (!result.valid) problems.push(`${chain}: chain broken at entry ${result.firstBrokenSeq}`);
      else if (head.seq !== manifest.auditHeads[chain].seq || head.hash !== manifest.auditHeads[chain].hash) problems.push(`${chain}: head differs from the manifest`);
    }
    return { ok: problems.length === 0, detail: problems.length ? problems.join('; ') : `${chains.length} chain${chains.length === 1 ? '' : 's'} intact` };
  });

  if (chained) await step(7, 'Check that no row points at a missing record', async () => {
    const saved = summary.saved.tables; const problems = [];
    const ids = (table) => new Set(Object.values(saved[table] ?? {}).map((r) => r.id));
    const businesses = ids('businesses');
    for (const [name, def] of Object.entries(TABLES)) {
      if (!def.tenantOwned) continue;
      const orphans = Object.values(saved[name] ?? {}).filter((r) => r.business_id && !businesses.has(r.business_id)).length;
      if (orphans) problems.push(`${name}: ${orphans} rows belong to a workspace that does not exist`);
    }
    let checked = 0;
    for (const [table, column, parent] of REFERENCES) {
      if (!TABLES[table]?.columns.includes(column) || !TABLES[parent]) { problems.push(`${table}.${column}: reference is not in the schema`); continue; }
      const parentIds = ids(parent);
      const rows = Object.values(saved[table] ?? {}).filter((r) => r[column]);
      checked += rows.length;
      const missing = rows.filter((r) => !parentIds.has(r[column])).length;
      if (missing) problems.push(`${table}.${column}: ${missing} rows point at a missing ${parent} record`);
    }
    return { ok: problems.length === 0, detail: problems.length ? problems.join('; ') : `${checked} references checked` };
  });

  if (app) await app.close();
  const recoveryMs = Date.now() - clock;
  const passed = steps.length === 7 && steps.every((s) => s.ok);
  const createdAt = manifest?.createdAt ?? null;
  const report = {
    drill: 'restore', startedAt: startedAt.toISOString(), passed, steps, backup: backup ? path.basename(backup) : null, backupCreatedAt: createdAt, backupEncrypted: manifest?.encrypted ?? null,
    backupAgeMinutes: createdAt ? Math.round((startedAt.getTime() - Date.parse(createdAt)) / 60_000) : null, recoveryMs, readyMs, targetMinutes,
    withinTarget: passed && recoveryMs <= targetMinutes * 60_000, rows: summary ? Object.values(summary.tables).reduce((a, b) => a + b, 0) : null, totalMs: Date.now() - t0,
  };
  if (!keepScratch && !scratchDir) fs.rmSync(scratch, { recursive: true, force: true });
  return report;
}

export function reportToMarkdown(r, { environmentNote }) {
  const rows = r.steps.map((s) => `| ${s.id} | ${s.title} | ${s.ok ? 'pass' : 'FAIL'} | ${s.ms} ms | ${s.detail.replace(/\|/g, '/')} |`).join('\n');
  return `# Restore drill report

Result: **${r.passed ? 'PASSED' : 'FAILED'}**

| Item | Value |
|---|---|
| Drill started | ${r.startedAt} |
| Backup used | ${r.backup ?? 'none'} |
| Backup created | ${r.backupCreatedAt ?? 'unknown'} (${r.backupAgeMinutes ?? 'n/a'} minutes old) |
| Backup encrypted | ${r.backupEncrypted === null ? 'unknown' : r.backupEncrypted ? 'yes' : 'no'} |
| Rows restored | ${r.rows ?? 'n/a'} |
| Verify, restore and start-up time | ${r.recoveryMs} ms (target ${r.targetMinutes} minutes: ${r.withinTarget ? 'met' : 'not met'}) |

| Step | What was checked | Result | Time | Detail |
|---|---|---|---|---|
${rows}

${environmentNote}
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const arg = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
  const report = await runRestoreDrill({ backupDir: arg('backups', './backups'), key: process.env.BACKUP_KEY || null, targetMinutes: Number(arg('target-minutes', 15)) });
  for (const s of report.steps) console.log(`${s.ok ? 'PASS' : 'FAIL'}  ${s.id}. ${s.title} - ${s.detail}`);
  console.log(report.passed ? `Restore drill passed in ${report.recoveryMs} ms.` : 'Restore drill FAILED.');
  const out = arg('report');
  if (out) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, reportToMarkdown(report, { environmentNote: 'Store driver: file (single host). The PostgreSQL drill is described in docs/phase-4/restore-drill.md.' }));
    fs.writeFileSync(out.replace(/\.md$/, '.json'), JSON.stringify(report, null, 2));
    console.log(`Report written to ${out}`);
  }
  process.exit(report.passed ? 0 : 1);
}
