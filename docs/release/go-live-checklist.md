# Go-live checklist

Nothing here is done unless someone records the evidence. Detailed wording lives in the linked files.

## 1. Owner actions

- [ ] Choose the voice provider and run the real-network test on at least two mobile networks (RN-01, RN-02; `docs/phase-4/launch-acceptance.md`)
- [ ] Caller ID approval for Bangladesh mobiles
- [ ] Written compliance answers C-01 to C-18, including quiet hours (RN-08; `docs/phase-0/`)
- [ ] Native review of the Bangla prompts and spoken numbers (RN-09); regional languages before they are used (`docs/phase-8/language-review.md`)
- [ ] Support and incident ownership (RN-07)
- [ ] Secrets and backup key kept in a secret manager and on paper (RN-11)
- [ ] Prices, trial, tax, payment and mail providers (`docs/phase-7/decisions.md`)
- [ ] Language model, speech and voice vendors, if the assistant is wanted (AI-01 to AI-06; `docs/phase-6/README.md`)

## 2. Developer work that needs network access

- [ ] PostgreSQL store adapter, with row locks for invoice numbers, the wallet and lockout counts (D8-68)
- [ ] Apply all migrations to PostgreSQL; run the suite on it; check row-level security (RN-04)
- [ ] Redis queue and coordination against a real server; S3 storage; separate worker processes (RN-10)
- [ ] Live voice provider adapter and callback verification (RN-03)
- [ ] Containers, CI pipeline, monitoring with the alert rules
- [ ] Restore drill (RN-05); real website webhook (RN-06)
- [ ] Browser (Playwright) run of every screen; PHP client run

## 3. Before and during the first real day

- [ ] Load test on staging, then set `MAX_IN_FLIGHT` and instance counts (`npm run scale:plan`)
- [ ] Rehearse: stop an instance, stop Redis, fail over the database (`docs/runbook.md`)
- [ ] Start in the test environment with staff phones, then a small share of real orders with a low daily budget
- [ ] Know where the emergency stop is
