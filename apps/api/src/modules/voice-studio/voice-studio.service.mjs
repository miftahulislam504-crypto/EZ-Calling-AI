import { createHash } from 'node:crypto';
import { AppError, AUDIO_LIMITS, DEFAULT_GREETING, DEFAULT_PROMPT_TEXT, FIXED_IVR, PROMPT_SLOTS, PROMPT_SLOT_KEYS, hmacSha256Hex, languageKit, newId, safeEqual } from '../../common/platform.mjs';
import { greetingFor, speechCodeOf, spokenOrderValues } from '../../common/spoken.mjs';
import { analyzeAudio } from './audio.mjs';
import { applyPronunciations, checkTemplate, renderTemplate } from './render.mjs';

const EXTENSION = { 'audio/wav': 'wav', 'audio/mpeg': 'mp3' };
const slotOf = (key) => PROMPT_SLOTS.find((s) => s.key === key);
/** The built-in wording of a slot: the Bangla pack, or the pack of another language (English and the regional varieties). */
const defaultTextFor = (language, key) => (language === 'bn' ? DEFAULT_PROMPT_TEXT[key] : languageKit.PROMPT_PACKS[language]?.[key] ?? DEFAULT_PROMPT_TEXT[key]);

/**
 * Voice Studio (plan section 4.6): the prompts customers hear. Each prompt slot has numbered versions; one is published at a time. A call pins the
 * published versions when it is queued, so editing a prompt never changes a call in flight (rule R-06). Prompts with variables are spoken by
 * text-to-speech; only prompts without personal data can be recordings, and recordings are served through short-lived signed links, never public URLs.
 */
export function createVoiceStudioService(core) {
  const { db, clock, config, services, metrics } = core;
  const scripts = db.table('voice_scripts');
  const assets = db.table('audio_assets');
  const dictionary = db.table('pronunciations');
  const now = () => clock.now().toISOString();
  const uploaded = metrics.counter('audio_uploads_total', 'Audio uploads by result', ['result']);
  const store = () => core.objectStore;
  const signingKey = () => `audio-url:${config.secrets.key.toString('base64')}`;

  const publicScript = (s) => ({ id: s.id, slot: s.slot, language: s.language, version: s.version, status: s.status, mode: s.mode, text: s.text, audioAssetId: s.audio_asset_id, note: s.note, createdAt: s.created_at, publishedAt: s.published_at });
  const publicAsset = (a) => ({ id: a.id, name: a.name, contentType: a.content_type, byteSize: a.byte_size, durationMs: a.duration_ms, sampleRate: a.sample_rate, channels: a.channels, checks: a.checks, createdAt: a.created_at });
  const published = (businessId, slot, language) => scripts.findOne((s) => s.business_id === businessId && s.slot === slot && s.language === language && s.status === 'published');

  const service = {
    slots: PROMPT_SLOTS,
    publicScript, publicAsset,

    /** Make sure the built-in prompt wording exists as published version 1. Idempotent; runs inside a transaction. */
    ensureDefaults(businessId, language = 'bn') {
      const stamp = now();
      for (const slot of PROMPT_SLOTS) {
        if (scripts.findOne((s) => s.business_id === businessId && s.slot === slot.key && s.language === language)) continue;
        scripts.insert({ id: newId(), business_id: businessId, slot: slot.key, language, version: 1, status: 'published', mode: 'tts', text: defaultTextFor(language, slot.key), audio_asset_id: null, note: language === 'bn' ? 'Built-in wording from the prompt pack. Needs native speaker review' : 'Built-in draft wording written without a native speaker. Needs native speaker review before live use', created_by: null, created_at: stamp, published_at: stamp, published_by: null });
      }
    },

    async list(businessId, language = 'bn') {
      await db.transaction(async () => service.ensureDefaults(businessId, language));
      const all = scripts.find((s) => s.business_id === businessId && s.language === language);
      return PROMPT_SLOTS.map((slot) => {
        const versions = all.filter((s) => s.slot === slot.key).sort((a, b) => b.version - a.version);
        return { ...slot, published: versions.find((s) => s.status === 'published') ? publicScript(versions.find((s) => s.status === 'published')) : null, versions: versions.map(publicScript) };
      });
    },

    async createVersion({ businessId, actorUser, slot, language = 'bn', text, mode = 'tts', audioAssetId = null, note = null }) {
      const def = slotOf(slot);
      if (!def) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'slot', message: `must be one of: ${PROMPT_SLOT_KEYS.join(', ')}` }] });
      const problems = checkTemplate(text, def);
      if (problems.length) throw new AppError('VALIDATION_FAILED', undefined, { details: problems.map((message) => ({ path: 'text', message })) });
      services.languages?.requireEnabled(businessId, language);
      if (mode === 'audio') {
        if (!def.staticAudioAllowed) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'mode', message: 'This prompt contains order details, so it must be spoken by text-to-speech. Only prompts without personal data can be recordings' }] });
        const asset = audioAssetId && assets.get(audioAssetId);
        if (!asset || asset.business_id !== businessId) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'audioAssetId', message: 'choose an uploaded recording' }] });
      }
      return db.transaction(async () => {
        service.ensureDefaults(businessId, language);
        const version = Math.max(...scripts.find((s) => s.business_id === businessId && s.slot === slot && s.language === language).map((s) => s.version)) + 1;
        const row = scripts.insert({ id: newId(), business_id: businessId, slot, language, version, status: 'draft', mode, text, audio_asset_id: mode === 'audio' ? audioAssetId : null, note, created_by: actorUser.id, created_at: now(), published_at: null, published_by: null });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'voice_script.created', targetType: 'voice_script', targetId: row.id, metadata: { slot, version, mode } });
        return publicScript(row);
      });
    },

    async publish({ businessId, actorUser, scriptId }) {
      return db.transaction(async () => {
        const row = scripts.get(scriptId);
        if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Prompt version not found');
        if (row.status === 'published') throw new AppError('CONFLICT', 'This version is already published');
        const stamp = now();
        const current = published(businessId, row.slot, row.language);
        if (current) scripts.update(current.id, { status: 'archived' });
        const updated = scripts.update(scriptId, { status: 'published', published_at: stamp, published_by: actorUser.id });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'voice_script.published', targetType: 'voice_script', targetId: scriptId, metadata: { slot: row.slot, version: row.version, replaced: current?.version ?? null } });
        await services.languages?.noteWordingChanged({ businessId, language: row.language });
        return publicScript(updated);
      });
    },

    /** Preview a template with sample or given values. */
    preview({ businessId, slot, text, values, language = 'bn' }) {
      const def = slotOf(slot);
      if (!def) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'slot', message: 'unknown prompt' }] });
      const problems = checkTemplate(text, def);
      const sample = { greeting: greetingFor(language, null), business_name: 'Acme Store', ...spokenOrderValues(language, { external_order_id: 'ORD-10001', items: [{ name: 'Product A', quantity: 2 }], total_minor: 120000, currency: 'BDT' }), ...values };
      const rendered = renderTemplate(text, sample);
      const entries = dictionary.find((d) => d.business_id === businessId && d.language === 'bn');
      return { problems, text: applyPronunciations(rendered.text, entries), missing: rendered.missing };
    },

    // ---- pronunciation dictionary
    listPronunciations: (businessId) => dictionary.find((d) => d.business_id === businessId).sort((a, b) => a.term.localeCompare(b.term)).map((d) => ({ id: d.id, term: d.term, spoken: d.spoken, language: d.language, updatedAt: d.updated_at })),
    async savePronunciation({ businessId, actorUser, term, spoken, language = 'bn' }) {
      const key = term.trim().toLowerCase();
      return db.transaction(async () => {
        const existing = dictionary.findOne((d) => d.business_id === businessId && d.language === language && d.term === key);
        const row = existing ? dictionary.update(existing.id, { spoken, updated_at: now() }) : dictionary.insert({ id: newId(), business_id: businessId, term: key, spoken, language, created_by: actorUser.id, created_at: now(), updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'pronunciation.saved', targetType: 'pronunciation', targetId: row.id, metadata: { term: key } });
        return { id: row.id, term: row.term, spoken: row.spoken, language: row.language };
      });
    },
    async deletePronunciation({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const row = dictionary.get(id);
        if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Entry not found');
        dictionary.delete(id);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'pronunciation.deleted', targetType: 'pronunciation', targetId: id, metadata: { term: row.term } });
        return { deleted: true };
      });
    },

    // ---- audio assets
    listAssets: (businessId) => assets.find((a) => a.business_id === businessId).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(publicAsset),

    async uploadAudio({ businessId, actorUser, name, contentType, data }) {
      const buffer = Buffer.from(data, 'base64');
      if (buffer.length === 0 || buffer.toString('base64').replace(/=+$/, '') !== data.replace(/=+$/, '').replace(/\s/g, '')) { uploaded.inc({ result: 'rejected' }); throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'data', message: 'must be the file encoded as base64' }] }); }
      const analysis = analyzeAudio(buffer, contentType);
      if (!analysis.ok) { uploaded.inc({ result: 'rejected' }); throw new AppError('VALIDATION_FAILED', undefined, { details: analysis.checks.filter((c) => c.level === 'fail').map((c) => ({ path: 'data', message: c.message })) }); }
      const id = newId();
      const key = `audio/${businessId}/${id}.${EXTENSION[contentType]}`;
      await store().put(key, buffer, { contentType });
      try {
        const row = await db.transaction(async () => {
          const r = assets.insert({ id, business_id: businessId, name, content_type: contentType, byte_size: buffer.length, duration_ms: analysis.info.durationMs, sample_rate: analysis.info.sampleRate, channels: analysis.info.channels, checks: analysis.checks, storage_key: key, sha256: createHash('sha256').update(buffer).digest('hex'), created_by: actorUser.id, created_at: now() });
          await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'audio_asset.uploaded', targetType: 'audio_asset', targetId: id, metadata: { name, bytes: buffer.length, durationMs: analysis.info.durationMs } });
          return r;
        });
        uploaded.inc({ result: 'accepted' });
        return publicAsset(row);
      } catch (error) { await store().delete(key); throw error; }
    },

    async readAsset(businessId, id) {
      const row = assets.get(id);
      if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Recording not found');
      const file = await store().get(row.storage_key);
      if (!file) throw new AppError('NOT_FOUND', 'The recording file is missing');
      return { buffer: file.buffer, contentType: row.content_type };
    },

    async deleteAsset({ businessId, actorUser, id }) {
      const row = assets.get(id);
      if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Recording not found');
      if (scripts.findOne((s) => s.business_id === businessId && s.audio_asset_id === id && s.status !== 'archived')) throw new AppError('CONFLICT', 'This recording is used by a prompt version. Publish a different version first');
      await db.transaction(async () => { assets.delete(id); await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'audio_asset.deleted', targetType: 'audio_asset', targetId: id, metadata: { name: row.name } }); });
      await store().delete(row.storage_key);
      return { deleted: true };
    },

    /** A link a provider can fetch for a recording: valid for minutes, bound to the recording, never listed anywhere. */
    signedAudioUrl(assetId, nowMs = clock.nowMs()) {
      const exp = Math.floor(nowMs / 1000) + config.calls.signedUrlTtlSeconds;
      const sig = hmacSha256Hex(signingKey(), `${assetId}.${exp}`);
      return `${config.publicUrl.replace(/\/$/, '')}/api/v1/media/audio/${assetId}?exp=${exp}&sig=${sig}`;
    },
    async readSigned(assetId, exp, sig) {
      const expected = hmacSha256Hex(signingKey(), `${assetId}.${exp}`);
      if (!sig || !safeEqual(expected, sig) || Number(exp) < Math.floor(clock.nowMs() / 1000)) throw new AppError('NOT_FOUND', 'This link is not valid');
      const row = assets.get(assetId);
      if (!row) throw new AppError('NOT_FOUND', 'This link is not valid');
      const file = await store().get(row.storage_key);
      if (!file) throw new AppError('NOT_FOUND', 'This link is not valid');
      return { buffer: file.buffer, contentType: row.content_type };
    },

    /**
     * Freeze the prompts for one call attempt (rule R-06): the published version of every slot, the pronunciation entries, and the spoken variables
     * computed from the order. Later edits do not change a call that has been pinned. Runs inside a transaction (it may create the defaults).
     */
    pin({ businessId, language = 'bn', order, businessName, spokenName, greeting }) {
      service.ensureDefaults(businessId, language);
      const prompts = {};
      for (const slot of PROMPT_SLOTS) {
        const s = published(businessId, slot.key, language);
        prompts[slot.key] = { scriptId: s.id, version: s.version, mode: s.mode, text: s.text, audioAssetId: s.audio_asset_id };
      }
      const values = spokenOrderValues(language, order); const orderNumber = values.order_number;
      const variables = { greeting: greetingFor(language, greeting), business_name: spokenName || businessName, ...values };
      return {
        flow: { id: FIXED_IVR.id, version: FIXED_IVR.version }, language, prompts, variables, hasOrderNumber: orderNumber !== '',
        pronunciations: dictionary.find((d) => d.business_id === businessId && d.language === language).map((d) => ({ term: d.term, spoken: d.spoken })),
      };
    },

    /**
     * The pinned values of a workflow call: the spoken variables the workflow computed when it started, with the greeting and the business name
     * as spoken, and the pronunciation dictionary. A workflow call has no fixed prompt slots; its wording lives in the workflow version.
     */
    pinFree({ businessId, language = 'bn', variables, businessName, spokenName, greeting }) {
      return {
        flow: { id: 'workflow', version: 1 }, language, prompts: {}, hasOrderNumber: Boolean(variables.order_number),
        variables: { ...variables, greeting: greeting ? greetingFor(language, greeting) : variables.greeting || greetingFor(language, null), business_name: spokenName || variables.business_name || businessName },
        pronunciations: dictionary.find((d) => d.business_id === businessId && d.language === language).map((d) => ({ term: d.term, spoken: d.spoken })),
      };
    },

    /** One spoken line for a provider: variables filled in, brand names respelled. A value that is missing is left out, never spoken as a blank. */
    sayInstruction(snapshot, text, { voice = null, language = null } = {}) {
      const rendered = renderTemplate(text, snapshot.variables);
      if (!rendered.text) return { error: 'The line has nothing to say' };
      return { instructions: [{ type: 'say', text: applyPronunciations(rendered.text, snapshot.pronunciations), language: language ?? speechCodeOf(snapshot.language), voice }], missing: rendered.missing };
    },

    /** Render one pinned prompt for a provider. Returns instructions, or { error } when the prompt cannot be produced. */
    instructionsFor(snapshot, slotKey, { supportsTts = true, supportsAudio = true, voice = null } = {}) {
      const p = snapshot.prompts[slotKey];
      if (!p) return { error: `prompt ${slotKey} is not pinned` };
      if (p.mode === 'audio' && p.audioAssetId && supportsAudio) return { instructions: [{ type: 'play', url: service.signedAudioUrl(p.audioAssetId), assetId: p.audioAssetId }] };
      if (!supportsTts) return { error: 'The provider cannot speak text and this prompt has no usable recording' };
      const rendered = renderTemplate(p.text, snapshot.variables);
      if (rendered.missing.length) return { error: `missing value for ${rendered.missing.join(', ')}` };
      return { instructions: [{ type: 'say', text: applyPronunciations(rendered.text, snapshot.pronunciations), language: speechCodeOf(snapshot.language), voice }] };
    },
  };
  return service;
}
