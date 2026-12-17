#!/usr/bin/env node
// Backup command line (plan sections 15.1, 18).
//   BACKUP_KEY=<base64> node infrastructure/scripts/phase4/backup.mjs create  --data ./data --backups ./backups [--keep 14]
//   BACKUP_KEY=<base64> node infrastructure/scripts/phase4/backup.mjs verify  --backups ./backups
//   BACKUP_KEY=<base64> node infrastructure/scripts/phase4/backup.mjs restore --backups ./backups --target ./data-restored [--backup backup-YYYYMMDDTHHMMSSZ]
//   node infrastructure/scripts/phase4/backup.mjs list --backups ./backups
import fs from 'node:fs';
import path from 'node:path';
import { createBackup, listBackups, pruneBackups, restoreBackup, verifyBackup } from './backup-lib.mjs';

const [command, ...rest] = process.argv.slice(2);
const arg = (name, fallback) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : fallback; };
const key = process.env.BACKUP_KEY || null;
const backups = arg('backups', './backups');
const fail = (message) => { console.error(message); process.exit(1); };
const pick = () => { const name = arg('backup'); const all = listBackups(backups); const dir = name ? path.join(backups, name) : all[all.length - 1]; if (!dir || !fs.existsSync(dir)) fail('no such backup'); return dir; };

try {
  if (command === 'create') {
    if (!key) console.warn('WARNING: BACKUP_KEY is not set. This backup will NOT be encrypted. Do not keep unencrypted backups outside the server.');
    const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
    const { dir, manifest } = createBackup({ dataDir: arg('data', './data'), backupDir: backups, key, appVersion: version });
    console.log(`Backup written to ${dir} (${manifest.files.length} files, encrypted: ${manifest.encrypted}).`);
    if (arg('keep')) for (const removed of pruneBackups({ backupDir: backups, keepLast: Number(arg('keep')) })) console.log(`Removed old backup ${path.basename(removed)}`);
  } else if (command === 'verify') {
    const dir = pick(); const result = verifyBackup({ dir, key });
    if (!result.ok) fail(`Backup ${path.basename(dir)} FAILED: ${result.problems.join('; ')}`);
    console.log(`Backup ${path.basename(dir)} is intact (${result.manifest.files.length} files).`);
  } else if (command === 'restore') {
    const target = arg('target'); if (!target) fail('--target <empty folder> is required');
    const dir = pick(); const result = restoreBackup({ dir, target, key });
    console.log(`Restored ${result.files} files from ${path.basename(dir)} into ${target}. Check it with the restore drill, then point DATA_DIR at it.`);
  } else if (command === 'list') {
    for (const dir of listBackups(backups)) { const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); console.log(`${path.basename(dir)}  ${m.createdAt}  v${m.appVersion}  ${m.encrypted ? 'encrypted' : 'PLAIN'}`); }
  } else fail('usage: backup.mjs create|verify|restore|list');
} catch (error) { fail(error.message); }
