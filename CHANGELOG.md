# Changelog

The changelog for API users is served by the platform itself (developer portal). This file is the summary for the project.

## 0.8.0 (22 December 2026)

- Phase 8 complete: provider routing and contact center; connectors; analytics and optimization; marketplace, regional languages and client libraries; several-instance support.
- New in the last part: shared request limits and locks; sign-in lockouts kept in the database (migration 0012); drain and load shedding; Cluster screen; sizing tool; configuration rules for several instances.
- Fixed: two instances could not read each other's sealed secrets without a set key; sandbox call ids collided between processes; old type errors (the type check passes again); Phase 0 example files missing from the previous package; a retention test that raced the scheduled purge.

## 0.7.0 (11 December 2026)

- Multi-business SaaS (Phase 7).
