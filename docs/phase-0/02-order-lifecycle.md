# 02. Order Lifecycle Map

Plan reference: section 8.1 (order state), 8.2 (rules), 11.2 (events). The machine-readable source is `specs/order-lifecycle.json`; `tests/contract/order-lifecycle-spec.test.mjs` keeps this document's rules enforced.

## States

PENDING, CONFIRMATION_PENDING, CONFIRMED, CANCELLATION_REQUESTED, CANCELLED, PROCESSING, SHIPPED, DELIVERED. Terminal states: CANCELLED and DELIVERED.

## Diagram

```text
PENDING --workflow started--> CONFIRMATION_PENDING --key 1 / agent--> CONFIRMED --website--> PROCESSING --> SHIPPED --> DELIVERED
   |                                   |                                  ^  |
   |                                   |--key 3 / agent--> CANCELLATION_REQUESTED
   |                                   |                       |    |    (withdrawn by agent -> CONFIRMED)
   |                                   |                       |    +--approved by policy / website--> CANCELLED
   +--website cancel--> CANCELLED <----+--website cancel-------+
```

## Transition table

| From | To | Actor | Trigger |
|---|---|---|---|
| PENDING | CONFIRMATION_PENDING | platform | confirmation_workflow_started |
| PENDING | CANCELLED | website | order.cancelled |
| PENDING | CANCELLATION_REQUESTED | website | order.cancellation_requested |
| CONFIRMATION_PENDING | CONFIRMED | customer_ivr | dtmf_1 |
| CONFIRMATION_PENDING | CONFIRMED | agent | agent_confirmed |
| CONFIRMATION_PENDING | CANCELLATION_REQUESTED | customer_ivr | dtmf_3 |
| CONFIRMATION_PENDING | CANCELLATION_REQUESTED | agent | agent_recorded_cancellation_request |
| CONFIRMATION_PENDING | CANCELLATION_REQUESTED | website | order.cancellation_requested |
| CONFIRMATION_PENDING | CANCELLED | website | order.cancelled |
| CANCELLATION_REQUESTED | CANCELLED | business_policy | cancellation_approved |
| CANCELLATION_REQUESTED | CANCELLED | website | order.cancelled |
| CANCELLATION_REQUESTED | CONFIRMED | agent | cancellation_withdrawn |
| CONFIRMED | CANCELLATION_REQUESTED | agent | agent_recorded_cancellation_request |
| CONFIRMED | CANCELLATION_REQUESTED | website | order.cancellation_requested |
| CONFIRMED | PROCESSING | website | order.processing |
| CONFIRMED | CANCELLED | website | order.cancelled |
| PROCESSING | SHIPPED | website | shipment.shipped |
| PROCESSING | CANCELLED | website | order.cancelled |
| SHIPPED | DELIVERED | website | order.delivered |

Phase 2 additions: the website may report `order.cancellation_requested` (a customer asked to cancel on the site). It leads to CANCELLATION_REQUESTED only; the business decides, and the website then sends `order.cancelled`. A website event that is not a valid transition from the current state is recorded with `applied = false` and the reason, and the platform state does not change. The website's own status label is stored separately as `external_status`.

## Source of truth

- The website owns fulfilment states (PROCESSING, SHIPPED, DELIVERED, CANCELLED). The platform mirrors them in `orders` and `order_events`.
- The platform owns confirmation intent (CONFIRMATION_PENDING, CONFIRMED, CANCELLATION_REQUESTED) and reports it to the website by signed webhook.
- Customer intent (what the customer pressed) is stored separately from the provider call outcome (answered, busy, failed), as required by plan rule 8.2.

## Incoming website events and their effect

| Website event | Effect on the platform |
|---|---|
| `order.created` | Validate, deduplicate by idempotency key, check consent and eligibility, create exactly one confirmation workflow, schedule the call |
| `order.updated` | Update the mirror; the script version and data used by the call are pinned when the call is queued |
| `order.cancelled` | Cancel the scheduled call and the active workflow, stop retries |
| `order.processing`, `shipment.shipped`, `order.delivered` | Update the mirror, stop any pending confirmation work |

## Call level versus order level

A call has its own state machine (SCHEDULED, QUEUED, SUBMITTING, RINGING, ANSWERED, IN_PROGRESS, COMPLETED, NO_ANSWER, BUSY, FAILED, TRANSFER_PENDING, TRANSFERRED, CANCELLED). Provider callbacks only produce call events. The workflow converts call events into the order transitions above; a callback can never overwrite an arbitrary state.
