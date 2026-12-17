import { createHash } from 'node:crypto';
import { AppError, newId } from '../../common/platform.mjs';

/**
 * Text to speech for the agent (plan 4.6 and 5.1 step 8). Used when the platform produces the audio itself (streaming mode) and for the voice preview in
 * the dashboard. In turn mode the provider speaks the text. Audio that does not contain personal data (fixed lines: the opening, safety lines) is cached by
 * a hash of voice and text, so it is generated once. Audio that contains personal data is never cached and never given a public address; the cache key
 * is private to the workspace and the audio is only served to signed-in staff.
 */
export function createAiTtsService(core, { adapters }) {
  const { db, clock, objectStore, metrics } = core;
  const cache = db.table('ai_audio_cache');
  const now = () => clock.now().toISOString();
  const hits = metrics.counter('ai_tts_cache_total', 'Generated audio served from the cache or produced', ['result']);
  const keyOf = (businessId, provider, voice, text) => createHash('sha256').update(`${businessId}\n${provider}\n${voice}\n${String(text).normalize('NFC').replace(/\s+/g, ' ').trim()}`).digest('hex');

  const service = {
    voices: () => adapters.tts.voices?.() ?? [],
    /** @param {{ businessId: string, text: string, voice?: string, staticLine?: boolean }} input */
    async synthesize({ businessId, text, voice = 'bn-standard-female', staticLine = false }) {
      const clean = String(text ?? '').trim();
      if (!clean) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'text', message: 'Write what the voice should say' }] });
      if (clean.length > 500) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'text', message: 'Use up to 500 characters' }] });
      if (!service.voices().some((v) => v.id === voice)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'voice', message: 'Choose one of the listed voices' }] });
      const provider = adapters.tts.key; const key = keyOf(businessId, provider, voice, clean);
      if (staticLine) {
        const found = cache.findOne((c) => c.business_id === businessId && c.cache_key === key);
        if (found) { await db.transaction(async () => cache.update(found.id, { hits: found.hits + 1, last_used_at: now() })); hits.inc({ result: 'hit' }); return { id: found.id, cached: true, durationMs: found.duration_ms, characters: found.characters, mime: found.mime, voice, provider, usage: { tts: { characters: 0 } } }; }
      }
      const made = await adapters.tts.synthesize({ text: clean, voice });
      hits.inc({ result: staticLine ? 'miss' : 'uncached' });
      if (!staticLine) return { id: null, cached: false, audio: made.audio, mime: made.mime, durationMs: made.durationMs, characters: made.characters, voice, provider, usage: made.usage };
      const id = newId(); const storageKey = `ai-audio/${businessId}/${key}`;
      await objectStore.put(storageKey, made.audio, { contentType: made.mime });
      const row = await db.transaction(async () => cache.insert({ id, business_id: businessId, cache_key: key, provider, voice, characters: made.characters, duration_ms: made.durationMs, mime: made.mime, storage_key: storageKey, hits: 0, created_at: now(), last_used_at: now() }));
      return { id: row.id, cached: false, durationMs: made.durationMs, characters: made.characters, mime: made.mime, voice, provider, usage: made.usage };
    },
    async read(businessId, id) {
      const row = cache.get(id);
      if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Audio not found');
      const file = await objectStore.get(row.storage_key);
      if (!file) throw new AppError('NOT_FOUND', 'Audio not found');
      return { buffer: file.buffer, contentType: row.mime };
    },
    stats: (businessId) => { const rows = cache.find((c) => c.business_id === businessId); return { entries: rows.length, hits: rows.reduce((n, r) => n + r.hits, 0), characters: rows.reduce((n, r) => n + r.characters, 0) }; },
  };
  return service;
}
