# Phase 0: Product Discovery and Technical Validation

Plan reference: section 20, Phase 0. Exit criteria from the plan: one provider completes a real-network test reliably; commercial and regulatory requirements are understood.

## Status of each Phase 0 item

| Plan item | Deliverable | Status |
|---|---|---|
| Define first business use case | 01-first-use-case.md | Done. Owner decisions OD-01 to OD-11 still to be confirmed |
| Map exact order lifecycle | 02-order-lifecycle.md, specs/order-lifecycle.json | Done and tested |
| Define confirmation and cancellation rules | 03-confirmation-cancellation-rules.md | Done |
| Shortlist providers | 04-provider-shortlist.md | Done as an unverified longlist with vendor questionnaire |
| Test Bangla prompt and DTMF | bangla-prompt-pack.md, 05 groups B and C | Prepared; needs real handsets (owner) |
| Test agent transfer | 05 group E | Prepared; needs real handsets (owner) |
| Confirm local number and caller ID requirements | 06-number-caller-id-compliance.md, 05 group A | Checklist ready; written answers needed (owner and advisor) |
| Measure cost, concurrency and call quality | 07-cost-concurrency-model.md, `phase0:cost`, 05 groups G and H | Model and tooling done; needs measured inputs |
| Validate provider webhook and status API | webhook capture server, analyzer, 05 group F | Tooling done and tested; needs a real provider run |
| Document provider limitations | 08-provider-limitations-register.md | Register started with 8 hypotheses |

## Exit criteria

Not met yet. The tooling and documents are complete, but the exit gate requires a real-network run with a real provider account. This cannot be done from the build environment (no telephony and no network access). Run the test plan, fill `data/provider-results.json`, then:

```text
npm run phase0:score -- docs/phase-0/data/provider-results.json --strict
```

The command exits with code 0 only when a provider is eligible and the real-network run meets the thresholds (default: at least 50 calls and 95 percent success).

## Tooling

| Command | Purpose |
|---|---|
| `npm test` | Run all tests |
| `npm run phase0:capture` | Start the provider webhook capture server (see `.env.example`) |
| `npm run phase0:analyze -- captures/<provider>.jsonl` | Latency, duplicate and out-of-order analysis |
| `npm run phase0:cost -- <scenario.json>` | Cost per confirmed order and concurrency limit |
| `npm run phase0:score -- <provider-results.json>` | Selection gate scoring and exit check |

## Hand-off to Phase 1

Phase 1 (platform foundation) does not depend on which provider is chosen, because the provider sits behind the adapter interface. It can start in parallel with the real-network tests; the Phase 3 voice work must wait for the provider decision.
