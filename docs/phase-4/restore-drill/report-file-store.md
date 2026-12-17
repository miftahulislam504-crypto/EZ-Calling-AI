# Restore drill report

Result: **PASSED**

| Item | Value |
|---|---|
| Drill started | 2026-12-01T19:50:29.931Z |
| Backup used | backup-20261201T195029Z |
| Backup created | 2026-12-01T19:50:29.746Z (0 minutes old) |
| Backup encrypted | yes |
| Rows restored | 127 |
| Verify, restore and start-up time | 63 ms (target 15 minutes: met) |

| Step | What was checked | Result | Time | Detail |
|---|---|---|---|---|
| 1 | Find the newest complete backup | pass | 1 ms | backup-20261201T195029Z (1 backup on hand) |
| 2 | Check the manifest signature and every file | pass | 2 ms | 1 files verified, all decrypt |
| 3 | Restore into an empty scratch folder | pass | 2 ms | 1 files, 102350 bytes into /tmp/vap-restore-drill-QhiTCd/data |
| 4 | Same tables, same row counts, every row has a workspace | pass | 2 ms | 44 tables, 127 rows |
| 5 | Start the application from the restored copy | pass | 54 ms | readiness answered 200; workers were not started |
| 6 | Verify every audit chain and its head | pass | 0 ms | 2 chains intact |
| 7 | Check that no row points at a missing record | pass | 1 ms | 51 references checked |

Store driver: file (single host). The PostgreSQL drill is described in docs/phase-4/restore-drill.md.
Dataset: a seeded test workspace (three orders, one agent, one transferred call, audit history) on the file store, backed up with a random `BACKUP_KEY` and restored in the build environment. This proves the tooling and the checks. It does not prove a restore of your production data or of PostgreSQL.
