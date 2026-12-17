# Phase 6 decisions

Each decision says what was chosen, why, and what it costs.

**D6-01. The model proposes; the platform disposes.** A language model only does two things: it understands a sentence (intent, entities, a proposed tool) and it words an answer from facts. Everything that matters for safety is decided by code: whether identity is confirmed, whether a request needs a yes, whether the order state allows it, whether a reply may be spoken. A proposed tool that the intent does not allow is refused and recorded. Cost: more code in the platform and a model that is easy to replace; benefit: a better or worse model cannot make the assistant do something it must not.

**D6-02. The keypad stays the only way to confirm an order.** The assistant has no tool that confirms, cancels or refunds. The template runs the assistant first and the keypad menu after it. A customer who says "I want to cancel" is asked to confirm, and the result is a ticket that a person decides (plan decision 7: a request is not a cancellation). If the assistant cannot start, the normal introduction and menu run, so a confirmation never depends on the AI (plan decisions 5 and 10).

**D6-03. Sandbox models can never serve live customers.** Adapters declare `sandbox: true` and the platform refuses to switch the assistant on for the live environment while the language model is one. Otherwise a rule-based stand-in could talk to a real person because someone forgot a step.

**D6-04. Turn-based speech first; streaming is a separate proof.** Provider-side speech recognition (one turn, text back) works with an ordinary call-control provider and was built and tested. Real-time two-way audio needs a provider that streams media; the plan says that needs its own proof of concept. The turn taker and the latency judge are built; the measurement is an open item (AI-04). The assistant therefore speaks and listens in turns, which is slower than a human but dependable.

**D6-05. Fixed lines for everything safety-critical.** The introduction (who, automated, what it can do), asking for identity, the warning not to share codes, hand-over and confirmation questions are fixed Bangla text, reviewed once (`bangla-review.md`), never written by a model.

**D6-06. Identity is the last four digits of the order number.** It is a light check: someone holding the order number can pass it. It stops a wrong person who answers the phone from hearing order details, and it is the strongest check that needs nothing the customer does not already have. It is never used to allow a change; changes only record a request. Businesses that need more must add a second factor outside this phase.

**D6-07. Consequential requests need an explicit yes and an order that allows it.** Cancellation and address change only while the order has not shipped; a refund request only after delivery. The yes is read by the platform from the next turn, not claimed by the model. The turn that confirmed it is stored with the tool call.

**D6-08. Approved knowledge only, found by words, not by meaning.** Retrieval is lexical (BM25 on stemmed Bangla words with a spelling-variant assist). It is deterministic, needs no network, and can be explained to a business: the answer is the passage that was found. A weak match returns nothing and the assistant hands over. Embeddings may be added later behind the same function; they would need a model and a network.

**D6-09. Versions and a release gate.** Every configuration change is a new immutable version. A conversation keeps the version it started with. Changing a live agent switches it off until the new version passes the evaluation. The gate has nine checks, and the check for safety cases is 100 percent: one missed case blocks release. The platform's own rules (secrets, steering, opt-out, a recogniser that is unsure) do not depend on the model, so even a bad model keeps them.

**D6-10. Two retention periods and an append-only record.** The words of a conversation (default 30 days) and its summary (default 365 days) are cleared separately, by a scheduled job and at once on an erasure request. Counts, cost and the tool-call record stay, because they hold no words. Reading the words needs `calls.recordings.read` and is audited.

**D6-11. AI usage has its own ledger and budget.** Rows in `ai_usage_records` (append-only) and a per-day budget in the agent configuration. The call ledger and call budget of Phase 3 are untouched. Cost is an estimate from configured rates until provider invoices are reconciled (plan 14).

**D6-12. No new permissions, no new navigation area.** The assistant lives in Voice Studio and reuses existing permissions, so the 14 areas of plan 12.1 and the role matrix are unchanged.

**D6-13. Numbers are spoken as words.** Amounts and counts become Bangla words; order numbers and phone numbers are read digit by digit. Text to speech never has to guess how to read digits.

**D6-14. A transcript is not stored where the call log keeps its events.** The call log records the instructions sent back to the provider (what the assistant said); what the customer said goes only to the AI turn table, where retention applies.
