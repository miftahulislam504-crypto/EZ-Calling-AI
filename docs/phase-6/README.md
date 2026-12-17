# Phase 6: the AI voice agent

Plan references: sections 2.3, 5 (5.1 to 5.5), 6.2, 15.2, 16.2, 20 Phase 6. Built on the Phase 5 project without rewriting any working module.

## Read this first: what is proven and what is not

Everything in this phase runs against **sandbox models**: a rule-based language model, simulated speech recognition, a text to speech that produces silent audio of the right length, and the sandbox provider. They run with no network, so every rule, guard, limit, gate and screen is built and tested for real. But:

- The sandbox model scores 100 percent on the built-in evaluation sets because the sets and the rules were written by the same people. That proves the pipeline, the guards and the gate work. **It says nothing about how well a real model understands real callers.** The sets are drafts and must be reviewed by native Bangla speakers (`bangla-review.md`) and the same gate must be passed with the real model on recorded and transcribed real calls (`evaluation.md`).
- Nobody has measured whether a provider can carry a two-way audio stream for Bangladesh mobile calls fast enough. The measuring tool and the judge are built (`streaming-poc.md`); the measurement needs a real provider.
- The platform refuses to switch the assistant on for live calls while a sandbox model is installed, and refuses until an evaluation of the exact configuration has passed in the last 30 days. This is enforced in code, not left to a checklist (`ai-agent-admin.test.mjs`).

The project is still not ready to call real customers; the owner items of Phase 0 (real-network provider test, legal check) are unchanged and open.

## What the assistant does

A workflow call can include an **AI conversation** box. When the customer answers, the assistant says who is calling, that it is automated and what it can help with. Then it listens, one turn at a time, and answers questions about the customer's order and about policies the business has approved. It hands the call to a person whenever it is unsure, asked, or the customer is unhappy. It never confirms, cancels or refunds an order itself: those stay on the keypad (the next box of the workflow) or with a person.

```
customer speaks  ->  provider turns speech into text  ->  speech.collected event
  -> secrets removed -> attempts to steer the model refused -> speech clear enough?
  -> platform rules: opt-out, anger  -> model proposes intent and tool
  -> platform decides: identity, confirmation, order state  -> tool runs (server side)
  -> model words the answer from facts -> reply checked -> numbers spoken as Bangla words
  -> provider speaks it and listens again   (or: hand over, finish, give up)
```

## Plan section 20, Phase 6: item by item

| Plan item | What was built | Proof |
|---|---|---|
| Media streaming provider proof of concept | Turn-taking model (speech start, end of sentence, barge-in), the latency budget per stage, a judge, a report, a command line tool, an endpoint. **The measurement on a real provider is not done.** | `ai-understanding.test.mjs`, `streaming-poc-script.test.mjs`, `streaming-poc.md` |
| Speech-to-text | `listen` instruction, `speech.collected` and `speech.timeout` events, `speechInput` on the provider adapter, a speech recognition port with a sandbox adapter | `provider-speech.test.mjs`, `ai-adapter-contract.test.mjs` |
| Conversation orchestrator | One pipeline per turn with state kept per conversation, limits, silence and misunderstanding handling, summary | `ai-agent-calls.test.mjs` (18 tests) |
| Approved knowledge retrieval | Bangla articles, draft then approved, back to draft when edited, lexical retrieval with spelling variants, answer only from the passage found | `ai-agent-admin.test.mjs`, `ai-understanding.test.mjs` |
| Tool allowlist | Exactly six tools, arguments validated twice, a read tool only sees the customer on the call | `ai-text-guard.test.mjs`, `ai-agent-calls.test.mjs` |
| TTS response | A text to speech port, a voice choice, a private cache for fixed lines, numbers spoken as Bangla words | `ai-agent-admin.test.mjs` |
| Confidence and handoff | Speech confidence and understanding confidence thresholds, asking again, hand-over after repeated misunderstanding, identity failure, complaint, request, limit, cost | `ai-agent-calls.test.mjs` |
| Conversation evaluation | 68 built-in utterances in six groups, nine-check release gate, grounding probes, real-conversation metrics, human review | `ai-agent-admin.test.mjs`, `ai-understanding.test.mjs` |
| AI cost controls | Estimated cost per conversation, per day, conversations at once, per-turn and per-second limits, a separate AI ledger | `ai-agent-calls.test.mjs` |
| Consent and retention controls | Disclosure on every call, words and summaries kept for separate periods, export and erasure include them, reading words is a separate audited permission | `ai-agent-calls.test.mjs`, `ai-agent-admin.test.mjs`, `privacy.md` |
| Exit: a limited, approved use case with measurable accuracy and reliable human fallback | Template "Order confirmation with AI assistant": the assistant answers, the keypad confirms, and if the assistant cannot start the normal introduction and menu run. Measured by the evaluation and by live quality numbers. | `ai-agent-calls.test.mjs` |

Other plan items completed in this phase: the AI hand-over or error spike alert (16.2, now evaluated), the audio cache and voice choice of Voice Studio (4.6), the AI box of the workflow builder (4.5), speech input (4.7, inside the AI conversation only).

## Try it

1. Voice Studio, tab **AI assistant**: it is on in the test environment by default for new workspaces after you press Switch on. Look at the sandbox warning and the six tools.
2. Tab **Knowledge**: write an article in Bangla, for example the return policy. Approve it. Ask a question and see which passage answers it.
3. Workflows: new workflow from the template **Order confirmation with AI assistant**, publish, send an `order.created` event. The sandbox customer says what a test script tells it to (`sandbox.scriptSpeech`).
4. Tab **AI conversations**: the outcome, the summary, every tool call, and (with the permission) the words.
5. Tab **AI quality**: run the evaluation, see the gate, the live numbers, the cost, and preview the voice.

## What changed in the code

| Where | What |
|---|---|
| `packages/ai-agent` (new, pure, no I/O) | Bangla text, guards, tools, intents, sandbox model, ports, retrieval, datasets, evaluation, streaming model |
| `packages/provider-sdk` | `listen` instruction, two speech events, `speechInput`, sandbox speech script |
| `packages/workflow-engine` | `ai_conversation` box available with four exits; interpreter, simulator and checks; one new template (11 in all) |
| `apps/api/src/modules/ai-agent` (new) | Agent profile, knowledge, tools, conversation orchestrator, evaluation, cost, privacy, TTS, 25 routes |
| `apps/api/src/modules/calls` | `calls.flow.mjs` starts the assistant, passes speech to it, closes it on hang-up, reports transfers |
| `apps/api/src/modules/retention`, `alerts` | Erasure and export include AI conversations; the AI alert is evaluated |
| `prisma/migrations/0006_ai_voice_agent` | 10 tables, all with row-level security; 4 append-only; support tickets accept source `ai_agent` |
| `apps/dashboard` | Four tabs in Voice Studio; the AI box summary in the builder |
| `infrastructure/scripts/phase6`, `scripts/generate-ai-review.mjs` | Streaming judge; Bangla review sheet generator |

No new permissions were added: the assistant uses `voice.read`, `voice.manage`, `calls.read`, `calls.manage`, `calls.recordings.read`, `analytics.read` and `billing.read`.

## Open items for the owner

| Id | Item | Why it cannot be done here |
|---|---|---|
| AI-01 | Choose and install a real language model, speech recogniser and voice (`adapters.md`) | Needs network access, accounts and a decision on data location |
| AI-02 | Have native Bangla speakers review `bangla-review.md`, and extend the test utterances with recorded and transcribed real calls | Needs people and recordings |
| AI-03 | Pass the evaluation gate with the real model | Follows AI-01 and AI-02 |
| AI-04 | Run the streaming proof of concept against the shortlisted provider on at least two mobile networks | Needs a real provider and real calls |
| AI-05 | Legal check of automated calls, disclosure wording, transcript storage and the retention periods for each business | Needs a qualified adviser |
| AI-06 | Decide the real cost rates (they are estimates until provider invoices are reconciled) | Needs provider prices |
