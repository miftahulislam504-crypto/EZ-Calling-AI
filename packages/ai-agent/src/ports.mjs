// Ports for the three model services of an AI conversation (plan section 5.2): the language model, speech to text and text to speech. The platform
// never depends on one vendor. Every adapter is a plain object with a key, a capability profile and the methods below; assertAdapter() checks the
// shape, and tests/helpers/ai-adapter-contract.mjs holds the behaviour every adapter must show. The sandbox adapters need no network.
//
//   language model  understand({ utterance, history, awaiting })          -> { intent, confidence, entities, toolCalls: [{ name, args }], usage }
//                   respond({ intent, entities, facts, snippets, ... })    -> { text, usage }
//                   summarize({ turns, outcome })                          -> { text, usage }
//   speech to text  transcribe({ audio })                                  -> { text, confidence, language, durationMs, usage }
//   text to speech  synthesize({ text, voice })                            -> { audio, mime, durationMs, characters, voice, usage }
//
// usage is what the adapter consumed, so the platform can write the cost ledger: llm { inputTokens, outputTokens }, stt { seconds }, tts { characters }.

export const LLM_METHODS = Object.freeze(['understand', 'respond', 'summarize']);
export const STT_METHODS = Object.freeze(['transcribe']);
export const TTS_METHODS = Object.freeze(['synthesize']);

export const MODEL_CAPABILITIES = Object.freeze(['bangla', 'streaming', 'toolCalls', 'structuredOutput']);

/** @param {{ kind: 'llm' | 'stt' | 'tts', adapter: any }} input */
export function assertAdapter({ kind, adapter }) {
  const methods = { llm: LLM_METHODS, stt: STT_METHODS, tts: TTS_METHODS }[kind];
  const problems = [];
  if (!methods) throw new Error(`unknown adapter kind ${kind}`);
  if (!adapter || typeof adapter !== 'object') throw new TypeError('An adapter must be an object.');
  if (typeof adapter.key !== 'string' || !/^[a-z][a-z0-9-]{1,30}$/.test(adapter.key)) problems.push('key must be a short lowercase identifier');
  if (typeof adapter.label !== 'string') problems.push('label is required');
  if (!adapter.capabilities || typeof adapter.capabilities !== 'object') problems.push('capabilities are required');
  else for (const key of MODEL_CAPABILITIES) if (typeof adapter.capabilities[key] !== 'boolean') problems.push(`capability ${key} must be declared true or false`);
  for (const m of methods) if (typeof adapter[m] !== 'function') problems.push(`missing method ${m}`);
  if (problems.length) throw new Error(`Invalid ${kind} adapter: ${problems.join('; ')}`);
  return adapter;
}

/** Approximate token count used by the sandbox adapters (and as a floor for estimates): about one token for every three characters of Bangla. */
export const estimateTokens = (text) => Math.max(1, Math.ceil(String(text ?? '').length / 3));

// ---- sandbox speech to text. In turn mode the provider already sends a transcript, so the sandbox simply carries it; in streaming mode it
// reads the text a simulated audio frame list carries. It never listens to real audio.
export function createSandboxStt() {
  return {
    key: 'sandbox-stt', label: 'Sandbox speech to text (simulated)', sandbox: true, capabilities: { bangla: true, streaming: true, toolCalls: false, structuredOutput: false },
    async transcribe({ audio }) {
      const text = typeof audio === 'string' ? audio : String(audio?.text ?? '');
      const confidence = typeof audio?.confidence === 'number' ? audio.confidence : 0.9;
      const durationMs = Number.isFinite(audio?.durationMs) ? audio.durationMs : Math.max(600, text.length * 55);
      return { text, confidence, language: 'bn', durationMs, usage: { stt: { seconds: Math.ceil(durationMs / 1000) } } };
    },
  };
}

// ---- sandbox text to speech. It produces a real, valid WAV file of silence whose length follows the text, so the audio checks, the cache and the
// signed links all run on real bytes. It never produces speech.
export const SANDBOX_TTS_VOICES = Object.freeze([
  { id: 'bn-standard-female', label: 'Bangla standard (female)', language: 'bn' },
  { id: 'bn-standard-male', label: 'Bangla standard (male)', language: 'bn' },
]);

export function silentWav(durationMs, sampleRate = 8000) {
  const samples = Math.max(1, Math.round((durationMs / 1000) * sampleRate));
  const data = samples * 2;
  const buffer = Buffer.alloc(44 + data);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + data, 4); buffer.write('WAVE', 8); buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(data, 40);
  return buffer;
}

export function createSandboxTts() {
  return {
    key: 'sandbox-tts', label: 'Sandbox text to speech (silent audio)', sandbox: true, capabilities: { bangla: true, streaming: true, toolCalls: false, structuredOutput: false }, voices: () => SANDBOX_TTS_VOICES,
    async synthesize({ text, voice = 'bn-standard-female' }) {
      const characters = [...String(text ?? '')].length;
      if (!characters) throw new Error('There is nothing to speak');
      if (!SANDBOX_TTS_VOICES.some((v) => v.id === voice)) throw new Error(`Unknown voice ${voice}`);
      const durationMs = Math.max(400, characters * 65);
      return { audio: silentWav(durationMs), mime: 'audio/wav', durationMs, characters, voice, usage: { tts: { characters } } };
    },
  };
}
