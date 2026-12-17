import { AppError, DEFAULT_SCORECARD, QUEUE_DEFAULTS, QUEUE_LIMITS, QUALITY_LIMITS, SCREEN_POP_FIELDS, SKILL_MODES, WARM_TRANSFER_MODES, newId } from '../../common/platform.mjs';

/** Workspace settings of the advanced contact center (plan 4.8): queue, skill routing, warm transfer, after-call work, softphone, screen-pop and the quality scorecard. */
export function createSettings(core) {
  const { db, clock, services } = core;
  const table = db.table('contact_center_settings');
  const skills = db.table('contact_skills');
  const now = () => clock.now().toISOString();
  const fail = (path, message) => new AppError('VALIDATION_FAILED', undefined, { details: [{ path, message }] });

  const fromRow = (row) => ({
    queueEnabled: row?.queue_enabled ?? QUEUE_DEFAULTS.enabled, maxWaitSeconds: row?.max_wait_seconds ?? QUEUE_DEFAULTS.maxWaitSeconds, announceEverySeconds: row?.announce_every_seconds ?? QUEUE_DEFAULTS.announceEverySeconds,
    offerCallbackKey: row?.offer_callback_key ?? QUEUE_DEFAULTS.offerCallbackKey, skillMode: row?.skill_mode ?? QUEUE_DEFAULTS.skillMode, defaultSkills: row?.default_skills ?? [],
    warmTransfer: row?.warm_transfer ?? QUEUE_DEFAULTS.warmTransfer, whisperEnabled: row?.whisper_enabled ?? QUEUE_DEFAULTS.whisperEnabled, requireDisposition: row?.require_disposition ?? QUEUE_DEFAULTS.requireDisposition,
    softphoneEnabled: row?.softphone_enabled ?? QUEUE_DEFAULTS.softphoneEnabled, screenPopFields: row?.screen_pop_fields ?? [...QUEUE_DEFAULTS.screenPopFields],
    scorecard: row?.scorecard?.length ? row.scorecard : DEFAULT_SCORECARD.map((c) => ({ ...c })),
  });

  const settings = {
    get: (businessId) => fromRow(table.findOne((r) => r.business_id === businessId)),
    defaults: () => ({ ...fromRow(null) }),

    async update({ businessId, actorUser, patch }) {
      const next = settings.get(businessId);
      const int = (key, [min, max]) => { if (patch[key] === undefined) return; if (!Number.isInteger(patch[key]) || patch[key] < min || patch[key] > max) throw fail(key, `must be a whole number from ${min} to ${max}`); next[key] = patch[key]; };
      for (const key of ['queueEnabled', 'offerCallbackKey', 'whisperEnabled', 'requireDisposition', 'softphoneEnabled']) if (patch[key] !== undefined) next[key] = Boolean(patch[key]);
      int('maxWaitSeconds', [QUEUE_LIMITS.maxWaitSeconds.min, QUEUE_LIMITS.maxWaitSeconds.max]);
      int('announceEverySeconds', [QUEUE_LIMITS.announceEverySeconds.min, QUEUE_LIMITS.announceEverySeconds.max]);
      if (next.announceEverySeconds > next.maxWaitSeconds) throw fail('announceEverySeconds', 'cannot be longer than the longest wait');
      if (patch.skillMode !== undefined) { if (!SKILL_MODES.includes(patch.skillMode)) throw fail('skillMode', `must be one of ${SKILL_MODES.join(', ')}`); next.skillMode = patch.skillMode; }
      if (patch.warmTransfer !== undefined) { if (!WARM_TRANSFER_MODES.includes(patch.warmTransfer)) throw fail('warmTransfer', `must be one of ${WARM_TRANSFER_MODES.join(', ')}`); next.warmTransfer = patch.warmTransfer; }
      if (patch.defaultSkills !== undefined) {
        const keys = [...new Set(patch.defaultSkills)];
        for (const key of keys) if (!skills.findOne((s) => s.business_id === businessId && s.key === key && !s.archived_at)) throw fail('defaultSkills', `"${key}" is not an active skill`);
        next.defaultSkills = keys;
      }
      if (patch.screenPopFields !== undefined) {
        const fields = [...new Set(patch.screenPopFields)];
        if (fields.some((f) => !SCREEN_POP_FIELDS.includes(f))) throw fail('screenPopFields', `must be from: ${SCREEN_POP_FIELDS.join(', ')}`);
        next.screenPopFields = fields;
      }
      if (patch.scorecard !== undefined) {
        const list = patch.scorecard;
        if (!list.length || list.length > QUALITY_LIMITS.maxCriteria) throw fail('scorecard', `needs 1 to ${QUALITY_LIMITS.maxCriteria} criteria`);
        const keys = new Set();
        for (const [i, c] of list.entries()) { if (keys.has(c.key)) throw fail(`scorecard.${i}.key`, 'is used twice'); keys.add(c.key); }
        next.scorecard = list.map((c) => ({ key: c.key, label: c.label, weight: c.weight ?? 1 }));
      }
      return db.transaction(async () => {
        const row = table.findOne((r) => r.business_id === businessId);
        const cols = {
          queue_enabled: next.queueEnabled, max_wait_seconds: next.maxWaitSeconds, announce_every_seconds: next.announceEverySeconds, offer_callback_key: next.offerCallbackKey, skill_mode: next.skillMode, default_skills: next.defaultSkills,
          warm_transfer: next.warmTransfer, whisper_enabled: next.whisperEnabled, require_disposition: next.requireDisposition, softphone_enabled: next.softphoneEnabled, screen_pop_fields: next.screenPopFields, scorecard: next.scorecard,
          updated_by: actorUser.id, updated_at: now(),
        };
        if (row) table.update(row.id, cols); else table.insert({ id: newId(), business_id: businessId, ...cols, created_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'contact_center.settings_updated', targetType: 'contact_center_settings', targetId: businessId, metadata: { fields: Object.keys(patch) } });
        return settings.get(businessId);
      });
    },
  };
  return settings;
}
