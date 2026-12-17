# Streaming proof of concept

Plan 5.2 says an ordinary call-control API does not guarantee a low-latency two-way conversation and that a separate proof of concept is needed. Phase 6 built the part that needs no provider and the judge. The measurement itself is open (AI-04).

## What was built

- `createTurnTaker` (`packages/ai-agent/src/streaming.mjs`): turn taking over voice frames. It reports the start of speech, the end of a sentence after a silence, and a barge-in when the customer talks over the agent for long enough. A cough or a very short sound is ignored.
- `LATENCY_BUDGET` and `judgeStreamingPoc`: where the time of one turn may go, and a verdict stage by stage.
- `infrastructure/scripts/phase6/streaming-poc.mjs`: `--template`, `--judge`, `--self-check`; writes a Markdown report. `POST /ai/streaming-poc/judge` gives the same verdict.

## The budget

From the moment the customer stops talking to the first sound of the answer, 95th percentile, in milliseconds.

| Stage | Budget | Where to read it from |
|---|---|---|
| Endpointing | 600 | Last voice frame to the provider's end-of-speech event |
| Speech to text | 300 | End of speech to the final transcript |
| Language model | 700 | Transcript to the first usable reply text |
| Text to speech | 250 | Reply text to the first audio chunk |
| Network | 250 | First audio chunk sent to heard on the customer's phone (use a second phone or a provider loopback) |
| Whole turn | 1,800 | Sum |

## How to run it

1. Pick the provider from the Phase 0 shortlist that offers media streaming (`supportsMediaStreaming`).
2. Place at least 30 turns over at least two Bangladesh mobile networks, in normal and poor coverage. Include some interruptions (`bargeIn: true`).
3. Write the five numbers for each turn into a file shaped like `--template`.
4. `node infrastructure/scripts/phase6/streaming-poc.mjs --judge turns.json --provider "Name" --report docs/phase-6/streaming-poc/report.md`
5. Keep the report with the Phase 0 provider notes. A pass means the latency is acceptable; it does not mean the provider's Bangla speech recognition is accurate or that the calls are allowed.

Until this is done the assistant works in turns (the provider listens for one answer and returns text). That is slower than a human but dependable, and it is what the live assistant would use.
