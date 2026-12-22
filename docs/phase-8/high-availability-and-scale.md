# High availability and scale (Phase 8, part 5)

Status: built and tested in simulation. **Not ready to run as several instances in production** until the items under "Not proven" are done, above all the PostgreSQL store.

## Target shape

```text
                 Load balancer  (health check: GET /health/ready)
                  /                      \
          API instance 1            API instance 2 ... N      stateless
                  \                      /
     PostgreSQL (primary + standby)   Redis (primary + replica)   S3-compatible storage
                  /                      \
        Call workers (2+)   Workflow workers (2+)   Webhook workers (2+)
```

PostgreSQL is the only source of truth. Redis holds the job queue and short-lived shared state. Losing Redis data must never lose business data.

## What is shared, and where

| State | Single instance | Several instances |
|---|---|---|
| Business data, sessions, idempotency keys, call claims, sign-in lockouts | store (`file`) | PostgreSQL |
| Delayed and repeating jobs | memory queue | BullMQ on Redis |
| Request limits, API key limits | coordination `memory` | coordination `redis` |
| Start-up lock, list of running processes | coordination `memory` | coordination `redis` |
| Audio and export files | local disk | S3 |
| Secrets sealed in the database | `APP_SECRET_KEY` | the same `APP_SECRET_KEY` everywhere |

With `CLUSTER_INSTANCES` above 1 the API refuses to start unless all of these are shared.

## The coordination port

`packages/coordination` gives counters, leases, a small cache and presence. Sign-in lockouts are deliberately not in it: they are a security control and live in the `auth_lockouts` table (keyed hashes only). Two drivers: `memory`, and `redis` (a small RESP2 client with no dependency). The only Lua sent is "renew if mine" and "release if mine".

## When something fails

| Failure | What the platform does | What a person does |
|---|---|---|
| An API instance stops | The load balancer removes it after two failed checks. Others carry on | Restart it; see the Cluster screen |
| A deployment | The instance answers not ready, waits `DRAIN_DELAY_MS`, finishes requests, closes | Replace one instance at a time |
| A worker dies holding a call | The claim expires and the call is queued again. An unknown submission is reconciled, never dialed blind | Nothing |
| Redis unreachable | Requests and sign-ins keep working; lockouts are unaffected; each instance allows its share of every request limit; readiness says `degraded`; alert `SharedStateDegraded`. Delayed calls and webhooks wait, because the queue also lives in Redis | Restore Redis; check the failure queue |
| PostgreSQL unreachable | Readiness is `down`, the instance receives no traffic | Fail over to the standby |
| Too many requests on one instance | 503 `OVERLOADED` with `retry-after: 1` past `MAX_IN_FLIGHT`. Health checks always answer | Add instances or find the slow dependency |
| Voice provider outage | Circuit breaker and route failover (parts 1 and Phase 4) | Watch the incident |

While Redis is down, request limits are approximate: traffic the load balancer spreads unevenly may be refused a little early. Wrong passwords are still counted exactly, across all instances (decision D8-62).

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `CLUSTER_INSTANCES` | 1 | API instances expected |
| `INSTANCE_ID` | random | Name on the Cluster screen |
| `COORDINATION_DRIVER` | follows the queue | `memory` or `redis` |
| `COORDINATION_TIMEOUT_MS` / `COORDINATION_PROBE_MS` | 2000 / 5000 | Give up on Redis / try it again |
| `HEARTBEAT_MS` / `PRESENCE_TTL_MS` | 10000 / 30000 | Presence reporting |
| `MAX_IN_FLIGHT` | 400 in staging and production, else off | Load shedding |
| `DRAIN_DELAY_MS` | 5000 in staging and production, else 0 | Pause before closing |

`SHUTDOWN_GRACE_MS` must leave room for the drain delay: give the container a stop timeout of at least drain delay plus grace plus 5 seconds.

## Sizing

```bash
npm run scale:plan -- --orders-per-day 2000 --provider-concurrency-limit 30
```

The result is an estimate from stated assumptions (requests per second per instance, jobs per second per worker, and so on). Every assumption can be overridden. Replace them with figures measured on staging.

## Measured here

`node tests/load/run.mjs --orders 150 --report docs/phase-8/load-report.md` includes three instances with one stopped half way: every order was confirmed and nobody was dialed twice. All instances ran in one Node process on the in-memory store, so **these timings are not capacity figures**.

Found while testing several instances, and fixed:

1. Without `APP_SECRET_KEY` each process made its own key and could not read what another had sealed. A shared key is now required above one instance.
2. The sandbox provider numbered its calls from 1 in every process, so two instances produced the same call id and calls stayed unresolved. Ids now carry a random tag per process.

## Not proven

- **PostgreSQL store is not built.** Without it, more than one instance cannot run for real.
- The Redis driver is tested against a stand-in (`tests/helpers/fake-redis.mjs`), not a Redis server. Cluster mode and Sentinel discovery are not supported by the client; use one address that follows the primary.
- BullMQ has not run against a real Redis.
- `infrastructure/deployment/haproxy.example.cfg` and the new alert rules have not been loaded into HAProxy or Prometheus.
- No real load, failover or restore test on separate machines. No multi-region setup.
- Daily summary tables for very large call histories are not built; reports read the call tables directly (D8-67).
- When the PostgreSQL adapter is written, invoice numbering, the wallet and lockout counts must lock their row, or use one upsert or a sequence (D8-68).
