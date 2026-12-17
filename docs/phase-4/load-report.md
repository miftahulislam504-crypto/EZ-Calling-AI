# Load and resilience report

Run: 2026-12-01T19:58:26.738Z, base size 200 orders. One process, in-memory store, sandbox provider, simulated clock.

| Scenario | What was measured | Real time |
|---|---|---|
| Queue burst | 220 distinct orders, 60 repeated events; 124 orders/s accepted; 220 calls, 220 attempts, 220 dials, 0 duplicate dials; 0 left open | 64732 ms |
| Concurrency cap | cap 5, peak 5, 120 of 120 dialed in 23 waves, 0 duplicate dials | 27865 ms |
| Provider rate limit | limit 20 a minute, busiest minute 20; 120 of 120 confirmed in 10 simulated minutes | 29178 ms |
| Provider outage | breaker open: true; attempts used during outage: 0; recovery 12 simulated minutes (10332 ms real); 80 of 80 confirmed; 0 duplicate dials | 11357 ms |
| Queue emptied and workers dead | 8 workers dead; 72 dialed before their leases expired; recovery 3 simulated minutes; 80 of 80 confirmed; 0 duplicate dials | 8969 ms |
| Cost spike | budget 8000, spent 12000, 57 held, alert critical; dialed 3 today and 6 after the next day | 4136 ms |
| Webhook endpoint down | 5 requests reached the dead endpoint for 150 waiting events; 150 delivered after recovery in 1 simulated minutes | 2733 ms |
| Write contention | 400 concurrent requests, 0 server errors, 200 orders stored for 200 distinct, 3908 ms | 3964 ms |

What this shows: the platform's own rules hold under load. Nobody is called twice, limits are respected, retries use no attempts during an outage, state survives lost workers and an emptied queue, the budget stops spending, and the circuit breakers protect dead endpoints.

What it does not show: real network latency, a real provider's limits, PostgreSQL connection pools, Redis behaviour, or throughput of separate worker processes. Those need the staging stack (docs/phase-4/launch-acceptance.md, section "Needs the real environment"). Orders per second above is ingestion in one process and is not a capacity figure for production.

## Findings worth knowing

1. **The daily budget is a soft limit.** The check runs before a call starts, but a call's cost is only known when it ends. Calls already in flight can push spending past the budget by up to the number of simultaneous calls times the cost of one call (the cost spike run above spent 12,000 against a budget of 8,000 with 3 simultaneous calls at about 4,000 each). Keep the concurrency limit low if the budget must be tight. The budget alert turns critical as soon as the budget is used up.
2. **The in-memory store gets slower as data grows.** It copies every table at the start of each transaction so it can roll back, so the burst run above spent most of its time there (about 65 seconds for 220 orders in one process). This is the development and test store only; production uses PostgreSQL, whose cost per transaction does not grow with table size. Do not read these timings as capacity. They are useful as relative numbers between runs and for the correctness results next to them.
3. **A failing provider or website endpoint is protected from pressure.** During the outage run the provider received no call at all and no attempt was used up; the dead website endpoint received 5 requests for 150 waiting events.
