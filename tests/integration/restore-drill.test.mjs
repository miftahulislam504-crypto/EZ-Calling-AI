import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';
import { createBackup, listBackups, pruneBackups, restoreBackup, verifyBackup } from '../../infrastructure/scripts/phase4/backup-lib.mjs';
import { reportToMarkdown, runRestoreDrill } from '../../infrastructure/scripts/phase4/restore-drill.mjs';

const KEY = crypto.randomBytes(32).toString('base64');
const OTHER_KEY = crypto.randomBytes(32).toString('base64');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vap-drill-'));

/** A workspace on the file store with an agent, a transferred call, usage and audit history, then a clean shutdown so store.json is complete. */
async function seededDataDir() {
  const dataDir = tmp();
  const t = await startVoiceApp({ STORE_DRIVER: 'file', DATA_DIR: dataDir, APP_SECRET_KEY: Buffer.alloc(32, 5).toString('base64') });
  try {
    const v = await setupVoice(t);
    const agent = await v.owner.client.post(`/businesses/${v.businessId}/agents`, { name: 'Nusrat', phone: '01710000001' });
    assert.equal(agent.status, 201, agent.text);
    await v.owner.client.post(`/businesses/${v.businessId}/agents/${agent.json.agent.id}/presence`, { action: 'online' });
    await v.place(2);
    await v.advance(61);
    assert.equal(v.calls()[0].status, 'TRANSFERRED');
  } finally { await t.close(); }
  return dataDir;
}

test('a backup restores into a working copy: the drill passes every step', async () => {
  const dataDir = await seededDataDir(); const backups = tmp();
  try {
    createBackup({ dataDir, backupDir: backups, key: KEY, appVersion: '0.4.0' });
    const report = await runRestoreDrill({ backupDir: backups, key: KEY });
    assert.equal(report.passed, true, JSON.stringify(report.steps.filter((s) => !s.ok)));
    assert.equal(report.steps.length, 7);
    assert.ok(report.rows > 50, 'the restored copy holds the seeded data');
    assert.equal(report.withinTarget, true);
    assert.equal(report.backupEncrypted, true);
    const text = reportToMarkdown(report, { environmentNote: 'note' });
    assert.match(text, /Result: \*\*PASSED\*\*/); assert.match(text, /Verify, restore and start-up time/);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(backups, { recursive: true, force: true }); }
});

test('the backup is encrypted: nothing readable is left on disk, and the wrong key opens nothing', async () => {
  const dataDir = await seededDataDir(); const backups = tmp();
  try {
    const { dir, manifest } = createBackup({ dataDir, backupDir: backups, key: KEY });
    const stored = fs.readFileSync(path.join(dir, 'files', 'store.json.enc'));
    assert.ok(!stored.includes(Buffer.from('Nusrat')) && !stored.includes(Buffer.from('+8801710000001')), 'agent name and number are not readable in the backup');
    assert.equal(manifest.encrypted, true); assert.ok(manifest.mac);
    assert.equal(fs.statSync(path.join(dir, 'files', 'store.json.enc')).mode & 0o077, 0, 'backup files are owner-only');
    assert.match(verifyBackup({ dir, key: OTHER_KEY }).problems[0], /signature/);
    assert.match(verifyBackup({ dir, key: null }).problems[0], /BACKUP_KEY is required/);
    assert.throws(() => restoreBackup({ dir, target: path.join(tmp(), 'x'), key: OTHER_KEY }), /failed verification/);
    assert.throws(() => createBackup({ dataDir, backupDir: backups, key: 'c2hvcnQ=' }), /32 random bytes/);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(backups, { recursive: true, force: true }); }
});

test('a damaged or altered backup fails the drill at the integrity step', async () => {
  const dataDir = await seededDataDir(); const backups = tmp();
  try {
    const { dir } = createBackup({ dataDir, backupDir: backups, key: KEY });
    const file = path.join(dir, 'files', 'store.json.enc');
    const bytes = fs.readFileSync(file); bytes[bytes.length - 5] ^= 0xff; fs.writeFileSync(file, bytes);
    const report = await runRestoreDrill({ backupDir: backups, key: KEY });
    assert.equal(report.passed, false);
    assert.equal(report.steps.find((s) => s.id === 2).ok, false); assert.match(report.steps.find((s) => s.id === 2).detail, /store\.json: content does not match/);
    assert.equal(report.steps.length, 2, 'nothing is restored from a backup that failed its check');
    // an edited manifest is caught by its signature even if the files are untouched
    const dir2 = createBackup({ dataDir, backupDir: backups, key: KEY, now: new Date(Date.now() + 60_000) }).dir;
    const manifest = JSON.parse(fs.readFileSync(path.join(dir2, 'manifest.json'), 'utf8')); manifest.tables.orders = 999;
    fs.writeFileSync(path.join(dir2, 'manifest.json'), JSON.stringify(manifest));
    assert.match(verifyBackup({ dir: dir2, key: KEY }).problems[0], /signature/);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(backups, { recursive: true, force: true }); }
});

test('data that was already tampered with before the backup is caught by the audit chain step', async () => {
  const dataDir = await seededDataDir(); const backups = tmp();
  try {
    const file = path.join(dataDir, 'store.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    const victim = Object.values(saved.tables.audit_logs).find((r) => r.action === 'agent.created');
    victim.metadata = { linked: true, edited: 'after the fact' };
    fs.writeFileSync(file, JSON.stringify(saved));
    createBackup({ dataDir, backupDir: backups, key: KEY });
    const report = await runRestoreDrill({ backupDir: backups, key: KEY });
    assert.equal(report.passed, false);
    const failed = report.steps.find((s) => !s.ok);
    assert.equal(failed.id, 6); assert.match(failed.detail, /chain broken/);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(backups, { recursive: true, force: true }); }
});

test('a record that points at something missing is reported', async () => {
  const dataDir = await seededDataDir(); const backups = tmp();
  try {
    const file = path.join(dataDir, 'store.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    const [attempt] = Object.values(saved.tables.call_attempts);
    attempt.call_id = crypto.randomUUID();
    fs.writeFileSync(file, JSON.stringify(saved));
    createBackup({ dataDir, backupDir: backups, key: KEY });
    const report = await runRestoreDrill({ backupDir: backups, key: KEY });
    assert.equal(report.passed, false);
    assert.match(report.steps.find((s) => s.id === 7).detail, /call_attempts\.call_id: 1 rows point at a missing calls record/);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(backups, { recursive: true, force: true }); }
});

test('a restore never lands on top of existing data, and an interrupted backup is ignored', async () => {
  const dataDir = await seededDataDir(); const backups = tmp();
  try {
    const { dir } = createBackup({ dataDir, backupDir: backups, key: KEY });
    assert.throws(() => restoreBackup({ dir, target: dataDir, key: KEY }), /not empty/);
    const target = path.join(tmp(), 'restored');
    const result = restoreBackup({ dir, target, key: KEY });
    assert.equal(fs.readFileSync(path.join(target, 'store.json'), 'utf8'), fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'), 'the restored file is byte for byte the original');
    assert.ok(result.files >= 1);
    fs.mkdirSync(path.join(backups, 'backup-20990101T000000Z'), { recursive: true }); // no manifest: the backup was interrupted
    assert.equal(listBackups(backups).length, 1);
    assert.equal((await runRestoreDrill({ backupDir: path.join(tmp(), 'none'), key: KEY })).passed, false, 'no backup at all is a failed drill, not a pass');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(backups, { recursive: true, force: true }); }
});

test('old backups are pruned and the newest are kept; an unencrypted backup still verifies but says so', async () => {
  const dataDir = await seededDataDir(); const backups = tmp();
  try {
    for (let i = 0; i < 4; i += 1) createBackup({ dataDir, backupDir: backups, key: KEY, now: new Date(Date.UTC(2026, 11, 1, 10, i)) });
    const removed = pruneBackups({ backupDir: backups, keepLast: 2 });
    assert.equal(removed.length, 2); assert.deepEqual(listBackups(backups).map((d) => path.basename(d)), ['backup-20261201T100200Z', 'backup-20261201T100300Z']);
    assert.throws(() => pruneBackups({ backupDir: backups, keepLast: 0 }), /at least 1/);
    const plain = createBackup({ dataDir, backupDir: backups, now: new Date(Date.UTC(2026, 11, 2)) });
    assert.equal(plain.manifest.encrypted, false);
    const report = await runRestoreDrill({ backupDir: backups });
    assert.equal(report.passed, true); assert.equal(report.backupEncrypted, false);
    assert.match(report.steps[1].detail, /not encrypted/);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(backups, { recursive: true, force: true }); }
});
