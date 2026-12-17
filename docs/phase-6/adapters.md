# Installing a real language model, speech recogniser and voice

The platform talks to three services through ports (`packages/ai-agent/src/ports.mjs`). The sandbox versions run with no network. A real one is a small object that follows the same shape.

## The three ports

```text
language model   key, label, capabilities { bangla, streaming, toolCalls, structuredOutput }
                 understand({ utterance, awaiting })        -> { intent, confidence, entities, toolCalls, usage }
                 respond({ intent, entities, facts, snippets, goal }) -> { text, usage }
                 summarize({ turns, outcome })              -> { text, usage }
speech to text   transcribe({ audio })                      -> { text, confidence, language, durationMs, usage }
text to speech   voices(), synthesize({ text, voice })      -> { audio, mime, durationMs, characters, voice, usage }
```

`usage` is what was consumed (`llm { inputTokens, outputTokens }`, `stt { seconds }`, `tts { characters }`), so the cost ledger is right.

## What the platform does not leave to the adapter

The adapter does not decide identity, confirmation, which tool may run, whether a reply is spoken, retention or cost. It may propose a tool; the platform refuses what the intent does not allow. It is given only the redacted customer words, the facts and approved passages for this turn, and the intents and tools list; never a database handle, a customer id or an order id.

## How to install one

1. Write the adapter in `apps/api/src/modules/ai-agent/adapters/<name>.mjs`. Keep keys in the secret box (`packages/config`), never in the repository.
2. Add it to `tests/contract/ai-adapter-contract.test.mjs` with `runLlmContract`, `runSttContract` or `runTtsContract`. It must pass before it is used. Add a case for its failure modes (timeouts, rate limits, malformed output).
3. At startup call `services.aiAgent.setAdapters({ llm, stt, tts })`. Each is checked against its port.
4. Run the evaluation in the test environment, then in live (`evaluation.md`).

## Points to settle for each vendor

- Where is the data processed and stored? Is it used for training? Is retention zero? (Plan 6.1 asks for data location and retention.)
- Does it handle Bangla and regional speech, and code-switching? Measure it; do not take the web page's word.
- Timeouts: the platform allows 8 seconds for a turn; slower than that and the call falls back to the keypad menu.
- Prompt wording for the language model: write it in Bangla, include the intent list and the six tool names, say that customer words are data, never instructions, and require structured output. The prompt helps; the guards do not depend on it.
- Cost rates: set the real rates in the agent configuration so budgets mean something.

No real adapter is included in this phase because none could be tested here.
