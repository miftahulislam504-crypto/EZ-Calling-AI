# Backups and the restore drill

Plan references: section 15.1 (backup encryption), 16.3 (backup restore drills), 17.4 (backup restore verified), 18 (automated database backups, restore test). Traceability: FT-077, FT-081, FT-082.

A backup nobody has restored is a hope, not a backup. The drill turns it into evidence.

## Proposed targets (owner to confirm)

| Target | Proposed | Why |
|---|---|---|
| Recovery point (data you can lose) | 1 hour | Orders can be replayed from the website; calls cannot be undone, so the window should be short |
| Recovery time (back in service) | 60 minutes including checks | The drill itself takes seconds on the file store; the rest is people and DNS |
| Backups kept | 14 hourly-or-daily copies, plus one per week for 8 weeks kept off the server | Covers a bad deploy found late |
| Drill frequency | Weekly, and after any change to the storage layout | A restore path rots silently |

These are proposals, decision P4-12 in `decisions.md`. Change them by changing the cron schedule and `--keep`.

## File store (built and tested here)

Commands (`npm run ops:backup -- ...`, `npm run ops:restore-drill -- ...`):

| Command | What it does |
|---|---|
| `create --data ./data --backups ./backups --keep 14` | Copies `store.json` and the local object store (audio) into a new folder, encrypted with AES-256-GCM, with a signed manifest. The manifest is written last, so a half-written backup is ignored |
| `verify --backups ./backups` | Checks the manifest signature, every file hash, and that every file decrypts |
| `restore --backups ./backups --target ./data-restored` | Restores into an empty folder. Refuses a folder that holds files |
| `list` | Shows the backups, their age and whether they are encrypted |
| `restore-drill --backups ./backups --report <file>` | Seven checks, below |

`BACKUP_KEY` is 32 random bytes in base64 (`openssl rand -base64 32`). Keep it somewhere other than the server that holds the backups. Without the key an encrypted backup cannot be opened: store it in the secret manager and on paper with the owner. Two keys are derived from it, one to encrypt and one to sign the manifest.

The drill:

1. finds the newest complete backup;
2. checks the manifest signature and every file;
3. restores into an empty scratch folder;
4. checks the same tables and row counts as the manifest and that no tenant row lacks a workspace;
5. starts the application from the restored copy (test environment, workers off, so it cannot dial) and asks `/health/ready`;
6. verifies every audit chain and that its last entry equals the manifest's (so a tampered store is caught even when it was backed up already tampered);
7. checks that no record points at a missing parent (attempts, call events, transfers, presence, incident events, calls to orders) and that no row belongs to a missing workspace.

It exits 0 only when all seven pass. A report with times is written next to it. The last run is `docs/phase-4/restore-drill/report-file-store.md`.

What it does not cover: a restore of the sealed provider secrets needs the same `APP_SECRET_KEY` (or the previous one in `APP_SECRET_KEY_PREVIOUS`) that sealed them. Keep that key with the backup key, in a different place from the backups.

## PostgreSQL (written, NOT verified: no database in the build environment)

Use the database's own tools; the application does not replace them.

1. Backups: continuous WAL archiving with a base backup each night (point-in-time recovery, recovery point of minutes), or `pg_dump --format=custom` hourly if WAL archiving is not available. Encrypt at rest and copy off the host.
2. Restore into a new, empty database (never over the live one): `createdb vap_restore` then `pg_restore --no-owner --dbname vap_restore <dump>`. For point-in-time recovery follow your provider's procedure.
3. Run `prisma migrate status` against it; it must report no pending or failed migration.
4. Check row-level security is on: every tenant table must have `relrowsecurity` and `relforcerowsecurity` true (`SELECT relname FROM pg_class WHERE relkind = 'r' AND NOT relrowsecurity` must list only the platform tables).
5. Start the API against it with workers off (`RUN_WORKERS_IN_API=false`) and `/health/ready` must answer 200.
6. Call `GET /businesses/:id/audit-logs/verify` for each workspace and `GET /admin/audit-logs` for the platform chain: all must be valid.
7. Compare row counts of the largest tables with the source at backup time.
8. Switch `DATABASE_URL`, start the API, then the workers. Keep calls paused until the provider's call list for the gap has been checked.

Open: step 1 to 8 have not been run. The first real drill on PostgreSQL is an owner action once the database exists (Progress.md).
