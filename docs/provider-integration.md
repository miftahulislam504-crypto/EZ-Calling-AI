# Provider Integration

Plan reference: sections 6.1 to 6.3. Phase 0 delivers the selection gate and capability keys; Phase 3 delivers the adapter.

## Selection gate

Implemented in `packages/provider-sdk/src/selection-gate.mjs`. 15 weighted criteria (weights total 100). Hard gates: outbound coverage, caller ID, Bengali audio, DTMF reliability, status webhooks, transfer or bridge, webhook security, regulatory. Rules:

- A hard gate passes only with status `pass`.
- Criteria that depend on the real network (coverage, caller ID, audio, DTMF, status webhooks, transfer, concurrency) need `real_network` evidence. Documentation or sandbox evidence earns at most half credit and leaves the gate unverified.
- Verdicts: `eligible` (all hard gates passed), `incomplete` (no failure but something unverified), `rejected` (any hard gate failed).
- Phase 0 exit: an eligible provider with a real-network run of at least 50 calls and 95 percent success.

## Adapter interface (implemented in Phase 3)

```ts
interface VoiceProvider {
  createOutboundCall(input: OutboundCallInput): Promise<CallResult>;
  endCall(providerCallId: string): Promise<void>;
  transferCall(input: TransferInput): Promise<TransferResult>;
  getCallStatus(providerCallId: string): Promise<ProviderCallStatus>;
  verifyWebhook(request: ProviderWebhook): boolean;
  normalizeWebhook(request: ProviderWebhook): NormalizedCallEvent;
}
```

Capability keys (`packages/provider-sdk/src/capabilities.mjs`): supportsDtmf, supportsTts, supportsAudioPlayback, supportsTransfer, supportsMediaStreaming, supportsRecording, supportsCallerIdSelection. Every adapter must declare each key as true or false.

## Operating rules carried into Phase 3

- A create-call timeout is never blindly retried; query the provider status first.
- Duplicate dialing is prevented with correlation tracking and idempotency.
- Failover happens only after it is certain that no call was created.
- Provider-specific caller ID and compliance restrictions are respected.
- Raw provider payloads are stored; provider statuses are normalized into platform call events.

## Adapter contract in practice (Phase 3)

An adapter is one file in `packages/provider-sdk/src/adapters/` that exports a factory taking `{ webhookSecrets, clock }` and returns an object with `key`, `capabilities` and the methods listed above, then one line in `registry.mjs`. It must pass `runAdapterContract()` in `tests/helpers/adapter-contract.mjs` (add a call in `tests/contract/provider-adapter-contract.test.mjs`).

- `createOutboundCall` receives the platform attempt id as `clientReference`. Throw `ProviderError` only when the provider confirms no call was created (`retryable` tells whether to try later); throw `ProviderTimeoutError` when the outcome is unknown. A repeated `clientReference` must not create a second call.
- `getCallStatus({ clientReference })` must be able to find a call by that reference; reconciliation depends on it.
- Callbacks are normalised to `NormalizedCallEvent` (a stable `eventId` is required, it is the duplicate key). Instructions come back from the platform as a neutral list (`say`, `play`, `collect_dtmf`, `transfer`, `hangup`); `renderControl` turns them into the provider's own response format.
- The sandbox adapter shows all of this and drives the platform through its real callback path. Its scenarios are listed in the Voice providers tab.

## Listening (Phase 6)

Plan 6.2 lists seven capability keys. Hearing the customer in words is not one of them, so it is declared separately on the adapter as `speechInput`: `none` (keypad only), `transcript` (the provider listens for one turn and sends text with a confidence) or `stream` (the provider carries the audio and the platform transcribes it; needs `supportsMediaStreaming`). The assistant needs `transcript` or `stream` and `supportsTts`; otherwise the call follows "AI not available". The contract: a `listen` instruction (`timeoutSeconds`, `maxSeconds`) is answered by `speech.collected` (`transcript`, `confidence`, `language`, `speech_ms`) or `speech.timeout`. The sandbox adapter scripts what the simulated customer says with `scriptSpeech(number, [...])`.

Add to the Phase 0 provider test: Bangla speech recognition accuracy on real calls, the end-of-speech delay, whether the transcript confidence is meaningful, and the streaming latency (`docs/phase-6/streaming-poc.md`).
