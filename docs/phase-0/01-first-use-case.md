# 01. First Business Use Case: Order Confirmation

Plan reference: sections 2.1, 3, 22 (decision 1), 23 (Final MVP Definition).

## Goal

Reduce unconfirmed and fake orders on the owner's Custom E-commerce Website by calling the customer after order placement and capturing a keypad response. Reliability comes before AI (decision 1 and 10).

## Trigger and timing

| Item | Value |
|---|---|
| Trigger event | `order.created` from the website |
| Default delay | 60 minutes after the order is created (configurable per campaign) |
| Language | Bangla (recorded audio or TTS, decided by Phase 0 provider tests) |
| Channel | Outbound voice call with DTMF |

## Customer experience (fixed IVR)

1. Business identity and call purpose are announced (prompt P01). The call is identified as automated.
2. Order summary is read (P02).
3. Menu (P03): press 1 to confirm, 2 to speak to customer care, 3 to request cancellation.
4. Invalid or missing input gets one repeat (P08, P09), then the call ends and the retry policy applies.
5. Closing message (P04, P05, P07 or P10 depending on the choice).

## Outcomes written back to the website

| Customer action | Platform result | Website event |
|---|---|---|
| Presses 1 | Order becomes CONFIRMED, pending retries cancelled | `order.confirmed` |
| Presses 2 | Call is transferred to customer care, outcome logged | `agent.requested` |
| Presses 3 | Order becomes CANCELLATION_REQUESTED (not cancelled) | `order.cancellation_requested` |
| No answer, busy | Retry according to policy | `call.failed` or `call.completed` with outcome |
| Retries exhausted | Order stays CONFIRMATION_PENDING, outcome "unreached" | `workflow.completed` |

## Success metrics (measured from Phase 3 onward)

- Answer rate, confirmation rate, cancellation request rate, agent transfer rate, no-answer rate, failure rate.
- Cost per call and cost per confirmed order (see 07-cost-concurrency-model.md).
- Launch acceptance (plan 17.4): zero duplicate calls for a duplicate event; zero calls after a confirmed, cancelled or opted-out state.

## In scope for the MVP

Website event ingestion, consent and eligibility check, delayed scheduling, Bangla call, DTMF 1/2/3, customer care transfer with fallback, retry and quiet hours, call logs, website webhook sync, basic usage and cost reporting.

## Out of scope for the MVP (kept in later phases, not dropped)

AI voice agent, visual workflow builder, multi-provider routing, SaaS onboarding and billing. All remain tracked in `docs/feature-traceability.md`.

## Open decisions for the owner

Defaults below were confirmed by the owner on 2026-11-23 (OD-01 to OD-11), with one change: OD-04 quiet hours are 23:00 to 07:00 in the business timezone. The quiet-hours value must still be checked against legal advice (compliance item C-13). The defaults are not legal or commercial advice.

| ID | Decision | Proposed default | Needed by |
|---|---|---|---|
| OD-01 | Confirmation delay | 60 minutes (from plan) | Phase 3 |
| OD-02 | Maximum attempts and gap between attempts | 3 attempts, 30 minutes apart | Phase 3 |
| OD-03 | Order state when retries are exhausted | Stay CONFIRMATION_PENDING, notify website with outcome "unreached" | Phase 3 |
| OD-04 | Quiet hours (business timezone) | No calls 23:00 to 07:00 (owner decision, 2026-11-23); confirm against legal advice | Phase 3 |
| OD-05 | Customer care hours and fallback when no agent answers | Play P06 and create a callback request | Phase 4 |
| OD-06 | Which order states allow a cancellation request, and who approves it | Allowed before SHIPPED; approved by business staff | Phase 3 |
| OD-07 | Caller ID to display | Decided by provider test T-A02 and 06-number-caller-id-compliance.md | Phase 0 |
| OD-08 | Consent wording at checkout for transactional calls | Owner and legal advisor to supply text | Phase 2 |
| OD-09 | Which orders are eligible (all orders or only cash on delivery) | All new orders | Phase 3 |
| OD-10 | Greeting wording and whether order number is read digit by digit | See bangla-prompt-pack.md | Phase 0 |
| OD-11 | How a customer opts out of future calls | Through customer care or website; keypad opt-out is not in the MVP menu | Phase 3 |
