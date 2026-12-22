import { AppError, DEFAULT_LANGUAGE, LANGUAGES, LANGUAGE_LIMITS, PROMPT_SLOTS, DEFAULT_PROMPT_TEXT, languageByCode, languageKit, newId, resolveLanguage } from '../../common/platform.mjs';
import { greetingFor, numberingOf, speechCodeOf, spokenOrderValues } from '../../common/spoken.mjs';

/**
 * Regional language support (plan sections 1, 5.5 and 20 Phase 8). A workspace chooses which languages its calls may use and which one is the default.
 * A call is spoken in the customer's language when the workspace enabled it and, for a regional variety in the live environment, when a named person of the
 * workspace has signed off the wording. Anything else falls back along the language's chain to Bangla, so a customer is never called in wording nobody has read.
 */
export function createLanguagesService(core) {
  const { db, clock, services } = core;
  const langRows = db.table('workspace_languages'); const settingsTable = db.table('language_settings');
  const scripts = db.table('voice_scripts'); const defs = db.table('workflow_definitions');
  const now = () => clock.now().toISOString();

  const rowsOf = (businessId) => langRows.find((r) => r.business_id === businessId);
  const settingsOf = (businessId) => settingsTable.findOne((s) => s.business_id === businessId) ?? { default_language: DEFAULT_LANGUAGE, use_customer_language: true, updated_at: null };

  /** The workspace's languages as the call path needs them. Bangla is always enabled. */
  const stateOf = (businessId) => {
    const rows = rowsOf(businessId); const enabled = new Set([DEFAULT_LANGUAGE]); const reviewed = new Set();
    for (const r of rows) { if (r.enabled) enabled.add(r.code); if (r.review_state === 'reviewed') reviewed.add(r.code); }
    return { rows, enabled, reviewed, settings: settingsOf(businessId) };
  };

  const entry = (def, st) => {
    const row = st.rows.find((r) => r.code === def.code); const enabled = st.enabled.has(def.code);
    const reviewState = def.reviewRequiredForLive ? (row?.review_state === 'reviewed' ? 'reviewed' : 'needs_review') : 'not_required';
    const mine = scripts.find((s) => s.language === def.code && s.status === 'published');
    return {
      code: def.code, label: def.label, nativeName: def.nativeName, kind: def.kind, script: def.script, region: def.region, speechLocale: def.speechLocale, ai: def.ai, builtIn: def.builtIn, note: def.note, fallback: def.fallback,
      enabled, isDefault: st.settings.default_language === def.code, reviewRequired: def.reviewRequiredForLive, reviewState,
      reviewerName: row?.reviewer_name ?? null, reviewedAt: row?.reviewed_at ?? null, reviewNote: row?.review_note ?? null,
      usableInTest: enabled, usableLive: enabled && (!def.reviewRequiredForLive || reviewState === 'reviewed'), publishedPromptsCount: mine.filter((s) => s.business_id === st.rows[0]?.business_id).length,
    };
  };

  const saveSettings = (businessId, actorUser, patch) => {
    const row = settingsTable.findOne((s) => s.business_id === businessId); const stamp = now();
    if (row) settingsTable.update(row.id, { ...patch, updated_by: actorUser.id, updated_at: stamp });
    else settingsTable.insert({ id: newId(), business_id: businessId, default_language: DEFAULT_LANGUAGE, use_customer_language: true, ...patch, updated_by: actorUser.id, created_at: stamp, updated_at: stamp });
  };

  const service = {
    catalog: LANGUAGES,

    /** The state of every language of the catalog for one workspace. */
    get(businessId) {
      const st = stateOf(businessId);
      const published = (code) => scripts.find((s) => s.business_id === businessId && s.language === code && s.status === 'published').length;
      const items = LANGUAGES.map((def) => ({ ...entry(def, st), publishedPromptsCount: published(def.code), promptsTotal: PROMPT_SLOTS.length }));
      return { items, settings: { defaultLanguage: st.settings.default_language, useCustomerLanguage: st.settings.use_customer_language, updatedAt: st.settings.updated_at ?? null }, limits: LANGUAGE_LIMITS,
        limitations: [
          'Regional varieties are written in Bangla script and read by the standard Bangla voice. The wording is regional; the pronunciation is not.',
          'The wording of every regional variety is a draft written without a native speaker. Sign it off with a named reviewer before live calls use it.',
          'The AI assistant speaks Bangla only. A call in another language follows the keypad menu instead.',
          'Waiting-queue announcements and the whisper to an agent stay in Bangla.',
        ] };
    },

    /** Throws unless the language is enabled for the workspace. Bangla always is. */
    requireEnabled(businessId, code) {
      if (!languageByCode(code)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'language', message: 'is not a language the platform knows' }] });
      if (!stateOf(businessId).enabled.has(code)) throw new AppError('CONFLICT', `${languageByCode(code).label} is not enabled for this workspace. Enable it on the Languages tab first`);
    },

    async enable({ businessId, actorUser, code }) {
      const def = languageByCode(code); if (!def) throw new AppError('NOT_FOUND', 'Language not found');
      return db.transaction(async () => {
        const st = stateOf(businessId);
        if (!st.enabled.has(code) && st.enabled.size >= LANGUAGE_LIMITS.maxEnabled) throw new AppError('PLAN_LIMIT_REACHED', `A workspace can use at most ${LANGUAGE_LIMITS.maxEnabled} languages`);
        const stamp = now(); const row = st.rows.find((r) => r.code === code);
        if (row) langRows.update(row.id, { enabled: true, updated_at: stamp });
        else langRows.insert({ id: newId(), business_id: businessId, code, enabled: true, review_state: def.reviewRequiredForLive ? 'needs_review' : 'not_required', reviewed_by: null, reviewer_name: null, reviewed_at: null, review_note: null, created_at: stamp, updated_at: stamp });
        services.voiceStudio.ensureDefaults(businessId, code);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'language.enabled', targetType: 'language', targetId: code, metadata: { reviewRequired: def.reviewRequiredForLive } });
        return service.get(businessId);
      });
    },

    async disable({ businessId, actorUser, code }) {
      if (code === DEFAULT_LANGUAGE) throw new AppError('CONFLICT', 'Bangla cannot be turned off: it is where every other language falls back to');
      if (!languageByCode(code)) throw new AppError('NOT_FOUND', 'Language not found');
      return db.transaction(async () => {
        const st = stateOf(businessId);
        if (st.settings.default_language === code) throw new AppError('CONFLICT', 'This is the default language. Choose another default first');
        const row = st.rows.find((r) => r.code === code);
        if (row) langRows.update(row.id, { enabled: false, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'language.disabled', targetType: 'language', targetId: code, metadata: {} });
        return service.get(businessId);
      });
    },

    async setDefault({ businessId, actorUser, code }) {
      const def = languageByCode(code); if (!def) throw new AppError('NOT_FOUND', 'Language not found');
      return db.transaction(async () => {
        const st = stateOf(businessId);
        if (!st.enabled.has(code)) throw new AppError('CONFLICT', `Enable ${def.label} first`);
        if (def.reviewRequiredForLive && !st.reviewed.has(code)) throw new AppError('CONFLICT', `${def.label} needs a recorded review before it can be the default language`);
        saveSettings(businessId, actorUser, { default_language: code });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'language.default_changed', targetType: 'language', targetId: code, metadata: { from: st.settings.default_language } });
        return service.get(businessId);
      });
    },

    async updateSettings({ businessId, actorUser, useCustomerLanguage }) {
      return db.transaction(async () => {
        saveSettings(businessId, actorUser, { use_customer_language: useCustomerLanguage });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'language.settings_changed', targetType: 'language_settings', targetId: businessId, metadata: { useCustomerLanguage } });
        return service.get(businessId);
      });
    },

    /** A named person of the workspace states that a native speaker has read the wording. Recorded with the name, the day and a note. */
    async signOff({ businessId, actorUser, code, reviewerName, note }) {
      const def = languageByCode(code); if (!def) throw new AppError('NOT_FOUND', 'Language not found');
      if (!def.reviewRequiredForLive) throw new AppError('CONFLICT', `${def.label} does not need a review`);
      return db.transaction(async () => {
        const st = stateOf(businessId); const row = st.rows.find((r) => r.code === code);
        if (!row || !row.enabled) throw new AppError('CONFLICT', `Enable ${def.label} first`);
        const stamp = now();
        langRows.update(row.id, { review_state: 'reviewed', reviewed_by: actorUser.id, reviewer_name: reviewerName.trim(), reviewed_at: stamp, review_note: note?.trim() || null, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'language.reviewed', targetType: 'language', targetId: code, metadata: { reviewerName: reviewerName.trim() } });
        return service.get(businessId);
      });
    },

    async revokeReview({ businessId, actorUser, code }) {
      const def = languageByCode(code); if (!def) throw new AppError('NOT_FOUND', 'Language not found');
      return db.transaction(async () => {
        const row = rowsOf(businessId).find((r) => r.code === code);
        if (!row || row.review_state !== 'reviewed') throw new AppError('CONFLICT', 'There is no recorded review to remove');
        langRows.update(row.id, { review_state: 'needs_review', reviewed_by: null, reviewer_name: null, reviewed_at: null, review_note: null, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'language.review_revoked', targetType: 'language', targetId: code, metadata: {} });
        return service.get(businessId);
      });
    },

    /** Called when a prompt of the language is published. New wording has not been read by the reviewer, so the review is withdrawn (live calls fall back until it is signed off again). */
    async noteWordingChanged({ businessId, language }) {
      const row = rowsOf(businessId).find((r) => r.code === language);
      if (!row || row.review_state !== 'reviewed') return;
      langRows.update(row.id, { review_state: 'needs_review', reviewed_by: null, reviewer_name: null, reviewed_at: null, review_note: null, updated_at: now() });
      await services.audit.record({ businessId, actor: null, action: 'language.review_withdrawn', targetType: 'language', targetId: language, metadata: { reason: 'prompt_published' } });
    },

    /** Which language a call to this customer is spoken in, and why. Used by the call path and by the "try it" panel. */
    resolve({ businessId, requested = null, live }) {
      const st = stateOf(businessId);
      return resolveLanguage({ requested: st.settings.use_customer_language ? requested : null, enabled: [...st.enabled], defaultLanguage: st.settings.default_language, live, reviewed: [...st.reviewed] });
    },

    /** The language of one call: the customer's, else the order's, resolved for the call's environment. */
    forCall(call) {
      const customer = call.customer_id ? services.customers.get(call.business_id, call.customer_id) : null;
      const order = call.order_id ? services.orders.get(call.business_id, call.order_id) : null;
      return service.resolve({ businessId: call.business_id, requested: customer?.language ?? order?.customer_language ?? null, live: call.environment === 'live' }).language;
    },

    /** Number words other than Bangla that the workspace's enabled languages speak with: workflows pre-compute spoken values for each. */
    enabledNumberings(businessId) {
      return [...new Set([...stateOf(businessId).enabled].map(numberingOf))].filter((n) => n !== 'bn');
    },

    supportsAi: (language) => languageByCode(language)?.ai ?? false,
    speechCode: speechCodeOf,

    /** The fixed prompts of a language rendered with an example order, exactly as a call would speak them. */
    preview({ businessId, code }) {
      const def = languageByCode(code); if (!def) throw new AppError('NOT_FOUND', 'Language not found');
      service.requireEnabled(businessId, code);
      const sample = { greeting: greetingFor(code, null), business_name: 'Acme Store', ...spokenOrderValues(code, { external_order_id: 'ORD-10001', items: [{ name: 'Product A', quantity: 2 }], total_minor: 120000, currency: 'BDT' }) };
      const published = (key) => scripts.findOne((s) => s.business_id === businessId && s.slot === key && s.language === code && s.status === 'published');
      const lines = PROMPT_SLOTS.map((slot) => {
        const text = published(slot.key)?.text ?? (code === 'bn' ? DEFAULT_PROMPT_TEXT[slot.key] : languageKit.PROMPT_PACKS[code]?.[slot.key] ?? DEFAULT_PROMPT_TEXT[slot.key]);
        return { slot: slot.key, code: slot.code, label: slot.label, text, spoken: text.replace(/\{([a-z_]+)\}/g, (_, name) => sample[name] ?? '').replace(/\s+/g, ' ').replace(/\s+([,।.!?])/g, '$1').trim() };
      });
      return { language: code, speechLocale: def.speechLocale, example: sample, lines, platformLines: languageKit.SYSTEM_LINE_PACKS[code] ?? null };
    },

    /** What a call to a customer who speaks `language` would use today, for each environment. */
    explain({ businessId, language }) {
      if (!languageByCode(language)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'language', message: 'is not a language the platform knows' }] });
      return { test: service.resolve({ businessId, requested: language, live: false }), live: service.resolve({ businessId, requested: language, live: true }) };
    },

    /** Spoken boxes of the workspace's workflows that have no wording in an enabled language. A missing translation is spoken in Bangla, so this is a quality report, not an error. */
    coverage(businessId) {
      const st = stateOf(businessId); const codes = [...st.enabled].filter((c) => c !== DEFAULT_LANGUAGE);
      const rows = defs.find((d) => d.business_id === businessId && d.status !== 'archived').map((d) => {
        const cov = languageKit.translationCoverage(d.draft, codes);
        return { workflowId: d.id, name: d.name, environment: d.environment, status: d.status, boxes: cov.boxes, missing: cov.missing, complete: Math.round(cov.complete * 100), gaps: cov.rows.slice(0, 20) };
      });
      return { languages: codes, workflows: rows.sort((a, b) => b.missing - a.missing || a.name.localeCompare(b.name)), note: 'A box without wording in a language is spoken in Bangla.' };
    },
  };
  return service;
}
