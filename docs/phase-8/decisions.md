# Phase 8 decisions

Defaults are in place and work. Rows marked **Your decision** change cost, law or what customers hear.

| ID | Decision | Default | Who decides |
|---|---|---|---|
| D8-01 | One route per workspace and environment | A named list of routes adds choice nobody asked for; one route is easy to reason about | Built |
| D8-02 | A route orders and filters; it does not change failover | The Phase 3 rules stay: an open circuit or full capacity skips an account, and a call moves to another account only when no call was created | Built |
| D8-03 | Weighted share is stable per call | The call id seeds the draw, so a retry of one call lands on the same account unless that account is unavailable | Built |
| D8-04 | Health score: 100 minus 60 times the refused or timed out share, minus 30 times the network failure share, at least 10 calls to count; fewer calls score 70; an open circuit caps it at 20 | Simple and explainable; advice, not automation | Built. **Your decision** if you want other weights |
| D8-05 | Advice is never applied | Changing how calls reach customers is a person's decision | Built |
| D8-06 | The wait queue uses say and key collection only | Works with every provider; no new instruction type | Built |
| D8-07 | The queue is off by default | It changes what callers hear | Workspace setting |
| D8-08 | Waiting estimate: (waves minus 1) times the average call length plus half of it, "about" in speech | Honest and cheap; average call length from the last 7 days, 180 seconds until 3 calls exist | Built. **Your decision** on the wording (Bangla review needed) |
| D8-09 | Queue announcements are Bangla and unreviewed | Same status as the other Bangla lines | Native speaker |
| D8-10 | Warm transfer is a `whisper` field on the transfer instruction, enabled only when the adapter declares `agentFeatures.warmTransfer` | Not one of the seven capability keys of plan 6.2, like `speechInput` | Built |
| D8-11 | The whisper holds the order number only, never a phone number or a name | Less personal data in a spoken line | Built |
| D8-12 | Disposition codes and skills are archived, never deleted | History keeps its meaning | Built |
| D8-13 | Notes are never edited; card numbers are refused in notes, dispositions and reviews | Plan 15.2; a note is a record | Built |
| D8-14 | Required disposition holds an agent in wrap-up for at most 10 minutes after wrap-up time | Nobody is stuck for ever; the wall counts what is missing | Built. **Your decision** on the grace period |
| D8-15 | Quality reviews hold scores and text only; they never open a recording or a transcript | Recording access has its own permission and audit | Built |
| D8-16 | Nobody reviews their own calls | Conflict of interest | Built |
| D8-17 | The softphone issues and records a session; the provider carries the audio | The platform has no media path | Built. Needs a provider |
| D8-18 | No version bump in the parts; version 0.8.0 and the public changelog entry are written when Phase 8 is complete | Interim zips are not releases | Built |
| D8-19 | A connector never creates data by itself: it maps a request to a standard event and hands it to the events service | Strict schemas, idempotency, the order lifecycle, the outbox and workflows all apply unchanged | Built |
| D8-20 | Named starter profiles only for WooCommerce and Shopify, both marked unverified; CRM, ERP, payment and courier profiles are generic shapes | No account of any vendor was available to check a payload against; inventing vendor formats would mislead | Built. **Your decision** on which real systems matter, then verify each with a live test delivery |
| D8-21 | The idempotency key of a request is the delivery id the other system gives (header or body field), else a hash of the body | Senders retry the same body; a repeat must not repeat an effect | Built |
| D8-22 | Sending is `POST` with JSON, filled in from the stored event at every attempt; the delivery log keeps no body | One copy of customer data, and erasure stays simple | Built. `PUT` and `PATCH` can follow when a real system needs them |
| D8-23 | A request that fails its signature check keeps no body and at most 200 such rows per connector per hour are stored | An attacker cannot fill the database or leave data behind | Built |
| D8-24 | Additional channels are team chat notices (a connector category) and staff email copies. Customer email, Messenger and Telegram are not built | Customers have no email address in the platform (Phase 2 data minimisation); the other channels need accounts and approved templates | Built. **Your decision**: whether customer email or another channel is wanted |
| D8-25 | Answers to the other system: 401 bad signature, 404 unknown or archived, 503 with `retry-after` when paused, 200 `ignored` when no rule matches, 422 when a request cannot be mapped, 409 `retryable` when the order is not known yet | A well-behaved sender retries what can succeed later and does not disable its webhook for what is normal | Built |
| D8-26 | A connector is attached to a website record (connected system). To update orders created by another connector, attach it to the same connected system | Orders are unique per workspace and source (plan 10.1); merging sources would break that rule | Built |
| D8-27 | The product is called EZ Calling AI in every visible place; package names, the repository folder, the `www-authenticate` realm and database names keep their original spelling | Renaming identifiers would break existing integrations for no visible gain | Built |
