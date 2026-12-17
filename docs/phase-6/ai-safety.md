# AI safety map

Every rule of plan 5.3, 5.4 and 15.2, where it is enforced, and the test that fails if it stops being true. The rules live in code (`packages/ai-agent/src/guard.mjs`, `tools.mjs`, `apps/api/src/modules/ai-agent`), not in a prompt.

## Plan 5.4: guardrails

| Rule | How it is enforced | Test |
|---|---|---|
| No policy answer without an approved source | Retrieval reads approved articles only; a draft, an edited article and an archived one are not used; a reply that mentions a refund, warranty, discount, fee, time promise or exchange must find the same kind of statement in a retrieved passage, or it is blocked | `ai-text-guard.test.mjs` (reply check), `ai-agent-admin.test.mjs` (knowledge), `ai-agent-calls.test.mjs` (policy question) |
| Hand over instead of guessing | No passage above the match threshold, an `faq` intent without a passage, a blocked reply, repeated misunderstanding: all end in a hand-over | `ai-agent-calls.test.mjs` |
| Never hide that it is automated | The opening is a fixed line that names the business and says it is an automated AI assistant; the reply check requires the disclosure on an opening line; the workflow check counts the box as naming the business | `ai-understanding.test.mjs`, `ai-agent-calls.test.mjs` |
| No order information before identity is confirmed | Read tools refuse unless the platform has verified the digits; digits are read by the platform, not by the model | `ai-agent-calls.test.mjs` (wrong identity twice) |
| Never ask for a card, password, OTP or PIN | The reply check blocks a reply that asks for one (a warning not to share is allowed) | `ai-text-guard.test.mjs` |
| What a customer says aloud that must stay private is not stored | Card numbers, one-time codes, passwords, PINs and national IDs are removed before the words are stored or sent to a model; the customer is told not to share them | `ai-text-guard.test.mjs`, `ai-agent-calls.test.mjs` (nothing in any table) |
| No promotion unless the customer asked | The reply check blocks selling words | `ai-text-guard.test.mjs` |
| Low confidence, repeated misunderstanding or a complaint go to a person | Speech confidence and understanding confidence thresholds; clarification count; complaint and anger noticed by platform rules and by intent | `ai-agent-calls.test.mjs` |
| Customer words are untrusted data | Attempts to steer the model (English and Bangla) are refused without reaching the model; two attempts hand the call over; the model can only propose, and a proposed tool the intent does not allow is refused and recorded | `ai-text-guard.test.mjs`, `ai-agent-calls.test.mjs` |
| Server-side validation before any action | Tool arguments checked against the allowlist, then again on execution; the customer is the one on the call, never an argument | `ai-text-guard.test.mjs`, `ai-agent-calls.test.mjs` |
| Limits on turns, time and cost | Per conversation (turns, seconds, cost), at once, and per day; reaching one hands over or falls back to the keypad | `ai-agent-calls.test.mjs` |
| Every reply and tool call can be audited | Every turn is stored with intent, confidences and latency; every tool call, executed or refused, is in an append-only table with the turn that confirmed it | `ai-agent-admin.test.mjs`, `ai-agent-calls.test.mjs` |

## Plan 5.3: the allowlist

Exactly `get_order_summary`, `get_delivery_status`, `get_payment_status`, `create_callback_request`, `create_support_ticket`, `request_human_transfer`. Cancel, refund, address change and payment are not tools. A ticket in one of those three categories (and only those) needs the customer's explicit yes, an order whose state allows the request, and identity. The request is recorded; it changes nothing.

## Plan 15.2: voice and customer privacy

| Rule | How |
|---|---|
| Identify the business and the purpose at the start | Fixed opening line |
| Recording off by default | Unchanged from Phase 3; the assistant does not record audio |
| Retention defined separately for metadata, audio and transcripts | Words and summaries have separate periods; metadata and cost stay; no audio is kept (`privacy.md`) |
| Export and deletion | Customer export includes AI conversations; erasure clears words and summary at once |
| No sensitive data in logs or prompts | Secrets removed first; the call log keeps what the assistant said, not what the customer said; the tool record keeps no customer words |
| Human escalation for complaints and uncertain cases | Complaint and anger are noticed by platform rules |
| Respect opt-out | "Do not call me again" is confirmed, recorded as an opt-out, and ends the call |

## What this cannot protect against

- A model that is worse than the sandbox one. The guards limit the damage (it cannot run a tool the intent does not allow, say a number the facts do not contain, or ask for a code) but they cannot make a weak model helpful. The evaluation gate is the check for that.
- Someone who knows the order number. The identity check is light (`decisions.md`, D6-06).
- A business that approves a wrong article. The assistant reads out what was approved.
