# 08. Provider Limitations Register

Plan reference: section 20 (Phase 0: document provider limitations). Starts with hypotheses from research; each one is closed by a test result or written vendor answer. Add one row per limitation found.

| ID | Provider | Limitation or hypothesis | Impact | Evidence (test or document) | Mitigation | Status |
|---|---|---|---|---|---|---|
| L-01 | All | Caller ID presentation for Bangladesh mobiles may be restricted or replaced when calls are routed internationally | Customers may not recognise or answer the call | T-A02, T-A03, C-03 | Use a provider route with an approved local caller ID | Hypothesis |
| L-02 | All | DTMF detection quality can differ by country and route | Wrong or missed confirmations | T-C01 to T-C05 | Re-prompt once; agent fallback; measure per operator | Hypothesis |
| L-03 | All | Bengali TTS may mispronounce numbers or brand names | Confusing prompts | T-B02 | Recorded audio for fixed prompts; pronunciation dictionary | Hypothesis |
| L-04 | All | Transfer leg may be billed separately or lose audio quality | Higher cost, poor agent calls | T-E01 to T-E05 | Model the cost; test bridge quality | Hypothesis |
| L-05 | All | Callbacks may be duplicated, delayed or out of order | State corruption if processed naively | T-F01, T-F02 | Idempotent consumer, state machine validation, reconciliation job | Hypothesis |
| L-06 | All | Create-call timeouts may leave the call state unknown | Duplicate dial risk | T-F05, T-F06 | Reconcile via status API before any retry (rule R-11) | Hypothesis |
| L-07 | Local vendors | Menu may be fixed to confirm and cancel only | Cannot offer a separate agent option | Vendor answer | Use another vendor or the self-hosted option | Hypothesis |
| L-08 | All | Real-time media streaming may not be offered | AI voice agent (Phase 6) needs a different route | T-K01 | Separate Phase 6 proof of concept | Hypothesis |
