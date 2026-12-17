# 05. Real-Network Provider Test Plan

Plan reference: sections 6.1, 17.2, 20 (Phase 0 exit criteria). This plan must be executed by the owner or a tester with real handsets, because the sandbox used to build the project has no telephony access. Results are what turn gate criteria in `provider-results.json` from unknown into pass or fail.

## Preparation

- Handsets: at least two per Bangladesh mobile operator in use (Grameenphone, Robi, Banglalink, Teletalk), plus one landline if relevant. Record handset model and operator.
- Conditions: good signal, weak signal, indoors, and both peak (evening) and off-peak hours.
- Listeners: three native Bangla speakers rate audio on a 1 to 5 scale.
- Webhook endpoint: run `npm run phase0:capture` on a server with public HTTPS (a tunnel is fine for tests). Configure the provider callback URL as `https://<host>/webhook/<provider>`.
- Evidence: log every test in `evidence/evidence-log.template.csv` (copy to `evidence-log.csv`). Keep provider call IDs and the capture files.
- Prompts: use `bangla-prompt-pack.md`, with P12 played first so listeners know it is a test.
- Thresholds below are proposed starting points; the owner may tighten them.

## Test groups

Gate column: the criterion in `provider-results.json` that the test feeds.

### A. Connectivity and caller ID

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-A01 | Outbound call completes to each operator, 10 calls per operator | At least 9 of 10 connect and play audio | outbound_coverage |
| T-A02 | Caller ID shown on the handset | Expected approved number displayed; not "unknown" or replaced | caller_id |
| T-A03 | Caller ID not flagged or blocked by the operator or handset | No spam label and no blocking across operators | caller_id |
| T-A04 | Number provisioning lead time and documents needed | Written answer from the provider | caller_id |

### B. Bangla audio

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-B01 | Recorded prompts P01 to P10 played on a call | Average listener rating 4 or higher; no clipping or gaps | bangla_audio |
| T-B02 | TTS sentences S1 to S6 | Average rating 4 or higher for numbers; names correct or fixable by dictionary | bangla_audio |
| T-B03 | Gap between answer and first audio | Under 1.5 seconds | bangla_audio |
| T-B04 | Prompt playback with weak signal | Still intelligible; rating 3 or higher | bangla_audio |

### C. DTMF

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-C01 | Digits 1, 2 and 3, at least 30 presses per digit across operators | At least 98 percent detected correctly | dtmf_reliability |
| T-C02 | Invalid keys (0, 4 to 9, star, hash) | Detected and routed to the invalid branch | dtmf_reliability |
| T-C03 | No input | Timeout fires within the configured time | dtmf_reliability |
| T-C04 | Key pressed during prompt playback | Behaviour documented (accepted or ignored) | dtmf_reliability |
| T-C05 | Two digits pressed quickly | Behaviour documented; only the first is used | dtmf_reliability |

### D. Call outcomes

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-D01 | No answer, busy, rejected, phone off, invalid number | Each maps to a distinct, documented provider status | status_webhooks |
| T-D02 | Customer hangs up during prompt and during menu | Final status arrives and is recorded | status_webhooks |
| T-D03 | Voicemail or answering machine behaviour | Documented | status_webhooks |

### E. Transfer

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-E01 | Key 2 transfers to an agent phone | Agent answers; both parties hear each other | transfer_bridge |
| T-E02 | Agent busy or no answer | Failure is reported and the fallback P06 can be played | transfer_bridge |
| T-E03 | Customer hangs up during transfer | Final states are consistent | transfer_bridge |
| T-E04 | Audio quality on the bridged call | Rating 4 or higher | transfer_bridge |
| T-E05 | Billing of the transfer leg | Matches provider pricing | billing_increment |

### F. Webhooks and status API

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-F01 | Callback latency over at least 50 calls (`phase0:analyze`) | p95 under 10 seconds | status_webhooks |
| T-F02 | Duplicate and out-of-order callbacks (`phase0:analyze`) | Rates measured and documented; our processing must tolerate them | status_webhooks |
| T-F03 | Signature scheme | Documented and verifiable; unsigned or tampered callback rejected | webhook_security |
| T-F04 | Provider retry when our endpoint returns 500 (`CAPTURE_RESPONSE_STATUS=500`) | Retry schedule documented | status_webhooks |
| T-F05 | Status API lookup of a call after a simulated create-call timeout | Call can be found by provider ID or our reference | status_webhooks |
| T-F06 | Idempotency or client reference support on create call | Supported, or a documented alternative | status_webhooks |

### G. Concurrency and limits

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-G01 | Ramp to 1, 5, 10, 20 concurrent calls | Capacity meets the model in 07; no unexplained failures | concurrency |
| T-G02 | Exceed the rate limit deliberately | Throttling response is documented and recoverable | rate_limits_billing |

### H. Cost

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-H01 | Compare invoice or usage report with expected cost from `phase0:cost` | Difference under 5 percent | billing_increment |
| T-H02 | Charges for unanswered, busy and failed calls | Documented | billing_increment |

### I. Reliability

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-I01 | At least 50 scripted end-to-end calls across 5 days, covering keys 1, 2, 3, invalid and no input | At least 95 percent complete as scripted (a "successful call" means correct audio, correct DTMF result and all expected status callbacks received) | Phase 0 exit run |
| T-I02 | Provider status page, support response time and SLA | Written SLA or documented support channel | uptime_sla |

### J. Compliance and data

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-J01 | Written answers to the questions in 06-number-caller-id-compliance.md | Complete | regulatory |
| T-J02 | Data location, retention and deletion terms | Documented and acceptable | data_location |
| T-J03 | Recording is off by default and cannot be enabled silently | Confirmed | regulatory |

### K. Future AI readiness (document only)

| ID | Test | Pass criterion | Gate |
|---|---|---|---|
| T-K01 | Media streaming capability and audio format | Documented; the real proof of concept happens in Phase 6 | media_streaming |
| T-K02 | Data export and number portability process | Documented | portability |

## Reporting

For each candidate, update `provider-results.json` (status, evidenceType, evidence), set `reliability` from T-I01, then run `npm run phase0:score -- docs/phase-0/data/provider-results.json --strict`. The Phase 0 exit gate is met when one provider is eligible and the real-network run meets the thresholds.
