# 03. Confirmation and Cancellation Rules

Plan reference: sections 8.2, 9, 15.2. Prompt identifiers (P01 to P12) refer to `bangla-prompt-pack.md`. Rules are numbered so that tests and later code can cite them.

## Pre-call eligibility checks (executed before every attempt)

| ID | Check | Result when it fails |
|---|---|---|
| E-01 | Order is still CONFIRMATION_PENDING | Cancel the call job |
| E-02 | No other active confirmation workflow exists for this order | Do not create or start a second one |
| E-03 | Phone number is valid E.164 and not flagged invalid | Stop and flag for review |
| E-04 | Customer has transactional consent recorded for this purpose | Block the call |
| E-05 | Customer is not on the suppression or opt-out list | Block non-essential calls |
| E-06 | Current time in the business timezone is outside quiet hours | Reschedule to the next allowed window |
| E-07 | Attempt count and minimum gap respect the policy | Reschedule or end the workflow |
| E-08 | Daily and weekly customer contact cap not exceeded | Reschedule or end |
| E-09 | Business budget and provider concurrency limits allow the call | Queue until capacity exists |
| E-10 | Global emergency stop and business or campaign pause are off | Hold the job |

## Business rules

| ID | Rule |
|---|---|
| R-01 | Customer confirms (key 1): cancel pending retries, mark CONFIRMED, notify the website. |
| R-02 | Website sends order cancelled: cancel the scheduled call and workflow. |
| R-03 | Exactly one active confirmation workflow per order. |
| R-04 | Opt-out blocks all non-essential future calls. |
| R-05 | No calls during quiet hours. |
| R-06 | The call script version and order data used for a call are pinned when the call is queued. |
| R-07 | A cancellation request (key 3) is separate from an actual cancellation; only policy approval or a website event cancels. |
| R-08 | If transfer to an agent fails, run the fallback route (P06, then a callback request). |
| R-09 | Provider call outcome and customer intent are stored in separate fields. |
| R-10 | A failed website update never erases the platform's internal event history; the update is retried. |
| R-11 | A provider create-call timeout is never blindly retried; reconcile with the provider first (plan 6.3). |
| R-12 | Call recording is off by default. |
| R-13 | The call states that it is automated and names the business at the start (P01). |

## Outcome handling

| Situation | Order effect | Workflow effect | Prompt |
|---|---|---|---|
| Key 1 | CONFIRMED | Complete, cancel retries | P04, P10 |
| Key 2 | Unchanged | Transfer to agent; log outcome | P05 |
| Key 2, no agent available | Unchanged | Fallback: callback request, notify business | P06, P10 |
| Key 3 | CANCELLATION_REQUESTED | Complete, notify business staff | P07, P10 |
| Invalid key (not 1, 2 or 3) | Unchanged | Repeat menu once, then end and retry | P08 |
| No input | Unchanged | Repeat menu once, then end and retry | P09 |
| Customer hangs up mid-flow | Unchanged | Record outcome, retry by policy | none |
| No answer | Unchanged | Delayed retry | none |
| Busy | Unchanged | Retry by policy | none |
| Invalid number | Unchanged | Stop and flag | none |
| Rejected call | Unchanged | Stop or manual review | none |
| Provider outage | Unchanged | Queue until recovery | none |
| Dynamic audio unavailable | Unchanged | Play static fallback audio | P11 |
| Retries exhausted | Stays CONFIRMATION_PENDING (OD-03) | Complete with outcome "unreached" | none |

## Provider status to call outcome

Provider statuses differ per vendor. Each adapter (Phase 3) must map its statuses to the platform call states and record the raw provider payload. Phase 0 test group F produces the real mapping for the selected provider.
