# Deployment Guide

Plan reference: section 18. **Nothing here has been executed**: the authoring environment had no Docker, PostgreSQL, Redis or network. Treat every step as a checklist to verify.

## Environments

| Environment | `APP_ENV` | Notes |
|---|---|---|
| Local | `local` | Temporary secret key, loopback origins, file or memory store |
| Test | `test` | Automated tests; logging silent |
| Staging | `staging` | Strict configuration: https, secure cookies, mandatory secrets, PostgreSQL and Redis |
| Production | `production` | Same as staging, separate secrets and data |

## Strict configuration

`loadConfig` refuses to start in staging or production when any of these is wrong, and lists every problem: `PUBLIC_URL` not https, `APP_SECRET_KEY` missing or not 32 bytes, `STORE_DRIVER` not `postgres`, `QUEUE_DRIVER` not `bullmq`, `REQUIRE_MFA_FOR_PRIVILEGED=false`, `COOKIE_SECURE=false`, `PASSWORD_SCRYPT_N` below 32768. See `.env.example` for every setting.

## Steps (target state)

1. Provision PostgreSQL 16 and Redis 7. Create the `vap_app` login (the migration creates the role without login) and set its password.
2. Generate `APP_SECRET_KEY` and `METRICS_TOKEN`; store them in the secret manager.
3. Run the migration gate (`npm run migrations:check`), then apply migrations with the owner role (`prisma migrate deploy`).
4. Build the images: `docker build -f infrastructure/docker/api.Dockerfile -t vap-api .` and the dashboard equivalent.
5. Start the API with `STORE_DRIVER=postgres`, `QUEUE_DRIVER=bullmq`, `TRUST_PROXY=true` only behind your own proxy. Start the dashboard with `API_BASE_URL` pointing at the API.
6. Put TLS in front (load balancer or reverse proxy). The dashboard sets HSTS when `PUBLIC_URL` is https.
7. Check `/health/ready`, sign in as the first administrator (registration mode `bootstrap`), create the workspace and enable two-step verification.
8. Switch `REGISTRATION_MODE` to `closed` or keep `bootstrap` (it already refuses further sign-ups).

## Webhook worker

Run `apps/webhook-worker` (`npm run start:webhook-worker`, image `infrastructure/docker/webhook-worker.Dockerfile`) as a separate process and set `RUN_WORKERS_IN_API=false` on the API processes. It needs the shared queue and database, so it cannot run on the in-process drivers. The worker serves `/health/live` and `/health/ready` on `WORKER_HEALTH_PORT` (default 4100). Webhook settings: `WEBHOOK_TIMEOUT_MS`, `WEBHOOK_MAX_ATTEMPTS`, `WEBHOOK_BACKOFF_BASE_MS`, `WEBHOOK_CIRCUIT_THRESHOLD`, `WEBHOOK_CIRCUIT_OPEN_MS`, `API_KEY_RATE_LIMIT_PER_MINUTE`. `ALLOW_INSECURE_WEBHOOK_URLS` and `ALLOW_PRIVATE_WEBHOOK_TARGETS` cannot be true in staging or production; startup fails if they are.

## Rolling updates and rollback

The API shuts down gracefully, so rolling updates are safe once more than one instance exists and sessions live in PostgreSQL. Migrations must be backward compatible with the previous release for one deploy; the migration gate (`npm run migrations:check`) enforces this by refusing renames, new NOT NULL columns without a default, type changes and destructive statements unless the file carries an `-- allow-breaking: <reason>` or `-- allow-destructive: <reason>` line. Backups, the restore drill and the rollback steps are in `docs/runbook.md` (Phase 4) and `docs/phase-4/restore-drill.md`.

## Several instances

Set `CLUSTER_INSTANCES`, one shared `APP_SECRET_KEY`, `STORE_DRIVER=postgres`, `QUEUE_DRIVER=bullmq`, `COORDINATION_DRIVER=redis` and `STORAGE_DRIVER=s3`. Put a load balancer in front that checks `GET /health/ready` (example: `infrastructure/deployment/haproxy.example.cfg`). Give containers a stop timeout of at least `DRAIN_DELAY_MS` plus `SHUTDOWN_GRACE_MS` plus 5 seconds. Size with `npm run scale:plan`. Details and what is not proven: `docs/phase-8/high-availability-and-scale.md`.

## Current limitation

The PostgreSQL store adapter and the BullMQ driver need their client libraries, which could not be installed. Until then `docker-compose.yml` runs a staging-like stack with the durable-file store and sets `ALLOW_NON_DURABLE_STORE=true`. That is acceptable for a dry run only.
