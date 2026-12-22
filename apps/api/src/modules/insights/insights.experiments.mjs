import { createHash } from 'node:crypto';
import { AppError, EXPERIMENT_DEFAULTS, EXPERIMENT_LIMITS, INSIGHT_LIMITS, PROMPT_SLOT_KEYS, ROLES, analyticsKit, newId } from '../../common/platform.mjs';

const { twoProportionTest, wilson, sampleSizePerArm, confidenceLabel } = analyticsKit;

/**
 * Voice script experiments (plan 13.3 "voice script A/B testing"). An experiment compares two versions of one prompt slot of the fixed call
 * script on the same kind of calls. Each call is given a version once, by a stable draw from the experiment and the call, so every retry of a call
 * hears the same wording, and the split holds over many calls without anyone choosing who hears what.
 *
 * What is judged is the share of answered calls where the customer confirmed. No winner is shown before both versions have reached the planned
 * number of answered calls (looking early and stopping when the numbers look good gives false winners). The one early action is a safety stop: if the
 * new version is clearly worse with enough calls behind it, the experiment pauses by itself. Nothing is ever published without a person doing it.
 */
export function createExperiments(core, factsBuilder) {
  const { db, clock, services, logger } = core;
  const table = db.table('experiments'); const assignments = db.table('experiment_assignments'); const scripts = db.table('voice_scripts');
  const now = () => clock.now().toISOString();

  const publicScript = (id) => { const s = scripts.get(id); return s ? { id: s.id, slot: s.slot, version: s.version, status: s.status, mode: s.mode, text: s.text } : null; };
  const own = (businessId, id) => { const row = table.get(id); if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Experiment not found'); return row; };
  const campaignName = (businessId, id) => (id ? services.campaigns.get(businessId, id)?.name ?? 'Removed campaign' : null);

  /** Stable draw in [0, 100) for one call in one experiment. */
  const draw = (experimentId, callId) => (createHash('sha256').update(`${experimentId}|${callId}`).digest().readUInt32BE(0) / 4294967296) * 100;

  /** What each version did, from the calls it was given. */
  function stats(row) {
    const rows = assignments.find((a) => a.experiment_id === row.id);
    const callIds = new Map(rows.map((a) => [a.call_id, a.variant]));
    const data = factsBuilder.build({ businessId: row.business_id, environment: row.environment, days: 3650, purposes: ['order_confirmation'] });
    const arm = (variant) => {
      const mine = data.facts.filter((f) => callIds.get(f.id) === variant);
      const answered = mine.filter((f) => f.answered); const confirmed = answered.filter((f) => f.confirmed);
      const seconds = mine.reduce((s, f) => s + f.connectedSeconds, 0);
      const w = wilson(confirmed.length, answered.length);
      return {
        variant, assigned: rows.filter((a) => a.variant === variant).length, calls: mine.length, answered: answered.length, confirmed: confirmed.length,
        cancellationRequested: answered.filter((f) => f.cancellationRequested).length, agent: answered.filter((f) => f.agent).length, noDecision: answered.filter((f) => !f.decided && !f.open).length,
        confirmationRate: w.rate, low: w.low, high: w.high, averageSeconds: answered.length ? Math.round(seconds / answered.length) : null, costMinor: mine.reduce((s, f) => s + f.costMinor, 0), confidence: confidenceLabel(answered.length),
      };
    };
    const control = arm('control'); const challenger = arm('challenger');
    const test = twoProportionTest(control.confirmed, control.answered, challenger.confirmed, challenger.answered);
    const ready = control.answered >= row.target_per_arm && challenger.answered >= row.target_per_arm;
    // A split that drifts far from the plan means something is wrong with the draw or with the data: say so instead of trusting the result.
    const total = control.assigned + challenger.assigned; const planned = row.split_percent / 100;
    const splitZ = total >= 50 ? (challenger.assigned / total - planned) / Math.sqrt((planned * (1 - planned)) / total) : 0;
    const splitMismatch = Math.abs(splitZ) > 3.3;
    let verdict = 'collecting';
    if (ready) verdict = splitMismatch ? 'split_mismatch' : test.significant ? (test.difference > 0 ? 'challenger_better' : 'control_better') : 'no_clear_difference';
    const guardrail = control.answered >= EXPERIMENT_DEFAULTS.guardrailMinPerArm && challenger.answered >= EXPERIMENT_DEFAULTS.guardrailMinPerArm
      && test.pValue !== null && test.pValue < EXPERIMENT_DEFAULTS.guardrailPValue && test.difference < 0;
    return {
      control, challenger, difference: test.difference, ciLow: test.ciLow, ciHigh: test.ciHigh, pValue: ready ? test.pValue : null, interimPValue: test.pValue, targetPerArm: row.target_per_arm,
      progress: { control: Math.min(control.answered / row.target_per_arm, 1), challenger: Math.min(challenger.answered / row.target_per_arm, 1) }, ready, verdict, splitMismatch, guardrailBreached: guardrail,
      callsNeededPerArm: control.confirmationRate !== null ? sampleSizePerArm(control.confirmationRate, 0.05) : null,
      note: ready ? null : 'No winner is shown until both versions have reached the planned number of answered calls, so an early lucky streak cannot decide the result.',
    };
  }

  const toPublic = (row, { withStats = true } = {}) => ({
    id: row.id, environment: row.environment, name: row.name, slot: row.slot, language: row.language, campaignId: row.campaign_id, campaignName: campaignName(row.business_id, row.campaign_id),
    control: publicScript(row.control_script_id), challenger: publicScript(row.challenger_script_id), splitPercent: row.split_percent, targetPerArm: row.target_per_arm, status: row.status,
    startedAt: row.started_at, endedAt: row.ended_at, stopReason: row.stop_reason, winner: row.winner, note: row.note, createdAt: row.created_at, result: row.result,
    ...(withStats ? { stats: stats(row) } : {}),
  });

  const overlaps = (a, b) => a.business_id === b.business_id && a.environment === b.environment && a.slot === b.slot && a.language === b.language && (!a.campaign_id || !b.campaign_id || a.campaign_id === b.campaign_id);

  const service = {
    slots: PROMPT_SLOT_KEYS,

    /** @param {any} businessId @param {any} [options] */
    list(businessId, { environment } = {}) {
      return { items: table.find((e) => e.business_id === businessId && (!environment || e.environment === environment)).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((r) => toPublic(r)) };
    },
    get(businessId, id) { return toPublic(own(businessId, id)); },

    async create({ businessId, actorUser, input }) {
      return db.transaction(async () => {
        const { environment, name, slot, language = 'bn', campaignId = null, challengerScriptId, controlScriptId, splitPercent = EXPERIMENT_DEFAULTS.splitPercent, targetPerArm = EXPERIMENT_DEFAULTS.targetPerArm, note = null } = input;
        if (!PROMPT_SLOT_KEYS.includes(slot)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'slot', message: `must be one of: ${PROMPT_SLOT_KEYS.join(', ')}` }] });
        await services.voiceStudio.list(businessId, language); // makes sure the built-in wording exists as version 1
        const challenger = scripts.get(challengerScriptId);
        if (!challenger || challenger.business_id !== businessId || challenger.slot !== slot || challenger.language !== language) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'challengerScriptId', message: 'choose a version of the same prompt and language' }] });
        const control = controlScriptId ? scripts.get(controlScriptId) : scripts.findOne((s) => s.business_id === businessId && s.slot === slot && s.language === language && s.status === 'published');
        if (!control || control.business_id !== businessId || control.slot !== slot || control.language !== language) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'controlScriptId', message: 'choose a version of the same prompt and language' }] });
        if (control.id === challenger.id) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'challengerScriptId', message: 'the two versions must be different' }] });
        if (campaignId) { const c = services.campaigns.get(businessId, campaignId); if (!c || c.environment !== environment) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'campaignId', message: 'choose a campaign of the same environment' }] }); }
        if (table.findOne((e) => e.business_id === businessId && e.environment === environment && e.name === name)) throw new AppError('CONFLICT', 'An experiment with this name already exists');
        const stamp = now();
        const row = table.insert({
          id: newId(), business_id: businessId, environment, name, slot, language, campaign_id: campaignId, control_script_id: control.id, challenger_script_id: challenger.id, split_percent: splitPercent, target_per_arm: targetPerArm,
          status: 'draft', started_at: null, ended_at: null, stop_reason: null, winner: null, result: null, note, created_by: actorUser.id, created_at: stamp, updated_at: stamp,
        });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'experiment.created', targetType: 'experiment', targetId: row.id, metadata: { name, slot, environment } });
        return toPublic(row);
      });
    },

    async start({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const row = own(businessId, id);
        if (!['draft', 'paused'].includes(row.status)) throw new AppError('CONFLICT', 'Only a draft or paused experiment can be started');
        const running = table.find((e) => e.business_id === businessId && e.environment === row.environment && e.status === 'running' && e.id !== id);
        if (running.length >= INSIGHT_LIMITS.maxRunningExperiments) throw new AppError('CONFLICT', `At most ${INSIGHT_LIMITS.maxRunningExperiments} experiments can run at once in one environment`);
        const clash = running.find((e) => overlaps(e, row));
        if (clash) throw new AppError('CONFLICT', `"${clash.name}" is already testing this prompt on the same calls. Pause or conclude it first`);
        table.update(id, { status: 'running', started_at: row.started_at ?? now(), stop_reason: null, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'experiment.started', targetType: 'experiment', targetId: id, metadata: { name: row.name } });
        return toPublic(table.get(id));
      });
    },

    async pause({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const row = own(businessId, id);
        if (row.status !== 'running') throw new AppError('CONFLICT', 'Only a running experiment can be paused');
        table.update(id, { status: 'paused', stop_reason: 'manual', updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'experiment.paused', targetType: 'experiment', targetId: id, metadata: { name: row.name } });
        return toPublic(table.get(id));
      });
    },

    /** End an experiment and record which version was judged better (or none). Publishing is a separate step. */
    async conclude({ businessId, actorUser, id, winner, note = null }) {
      return db.transaction(async () => {
        const row = own(businessId, id);
        if (row.status === 'concluded') throw new AppError('CONFLICT', 'This experiment is already concluded');
        const snapshot = stats(row);
        table.update(id, { status: 'concluded', ended_at: now(), stop_reason: row.stop_reason === 'guardrail' ? 'guardrail' : snapshot.ready ? 'target_reached' : 'manual', winner, result: snapshot, note: note ?? row.note, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'experiment.concluded', targetType: 'experiment', targetId: id, metadata: { name: row.name, winner, ready: snapshot.ready } });
        return toPublic(table.get(id));
      });
    },

    /** Publish the challenger version through Voice Studio. Allowed only after the experiment is concluded with the challenger as winner. */
    async promote({ businessId, actorUser, id }) {
      const row = own(businessId, id);
      if (row.status !== 'concluded' || row.winner !== 'challenger') throw new AppError('CONFLICT', 'Conclude the experiment with the new version as the winner first');
      const published = await services.voiceStudio.publish({ businessId, actorUser, scriptId: row.challenger_script_id });
      await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'experiment.promoted', targetType: 'experiment', targetId: id, metadata: { name: row.name, scriptId: row.challenger_script_id } });
      return { experiment: toPublic(table.get(id)), published };
    },

    async remove({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const row = own(businessId, id);
        if (row.status === 'running') throw new AppError('CONFLICT', 'Pause the experiment before deleting it');
        for (const a of assignments.find((x) => x.experiment_id === id)) assignments.delete(a.id);
        table.delete(id);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'experiment.deleted', targetType: 'experiment', targetId: id, metadata: { name: row.name } });
        return { deleted: true };
      });
    },

    /**
     * Called while a call attempt is being prepared. Returns the pinned prompts with the experiment's version in place of the published one when an
     * experiment applies to this call. It never throws: a problem here must not stop a call from being made, so the published wording is used.
     */
    apply({ call, pinned }) {
      try {
        if (!pinned?.prompts || !Object.keys(pinned.prompts).length) return pinned;
        const running = table.find((e) => e.business_id === call.business_id && e.environment === call.environment && e.status === 'running' && e.language === pinned.language && pinned.prompts[e.slot] && (!e.campaign_id || e.campaign_id === call.campaign_id));
        if (!running.length) return pinned;
        const prompts = { ...pinned.prompts };
        for (const exp of running.sort((a, b) => a.created_at.localeCompare(b.created_at))) {
          let a = assignments.findOne((x) => x.experiment_id === exp.id && x.call_id === call.id);
          if (!a) {
            const variant = draw(exp.id, call.id) < exp.split_percent ? 'challenger' : 'control';
            a = assignments.insert({ id: newId(), business_id: call.business_id, experiment_id: exp.id, call_id: call.id, variant, script_id: variant === 'challenger' ? exp.challenger_script_id : exp.control_script_id, assigned_at: now() });
          }
          const s = scripts.get(a.script_id);
          if (s) prompts[exp.slot] = { scriptId: s.id, version: s.version, mode: s.mode, text: s.text, audioAssetId: s.audio_asset_id };
        }
        return { ...pinned, prompts };
      } catch (error) {
        logger?.warn?.('experiment assignment failed, the published wording is used', { error: String(error?.message ?? error) });
        return pinned;
      }
    },

    /** Safety stop. Pauses a running experiment whose new version is clearly worse. Runs on the periodic scan. */
    async guard(businessId) {
      const out = [];
      for (const row of table.find((e) => e.business_id === businessId && e.status === 'running')) {
        const s = stats(row);
        if (!s.guardrailBreached) continue;
        await db.transaction(async () => { table.update(row.id, { status: 'paused', stop_reason: 'guardrail', updated_at: now() }); await services.audit.record({ businessId, actor: { type: 'system' }, action: 'experiment.guardrail_paused', targetType: 'experiment', targetId: row.id, metadata: { name: row.name, difference: s.difference, pValue: s.interimPValue } }); });
        await services.notifications.notify({ businessId, kind: 'alert', severity: 'warning', title: `Experiment "${row.name}" was paused`, body: 'The new wording confirms clearly fewer orders than the current one. Review the results before starting it again.', link: '#/analytics/insights', roles: [ROLES.BUSINESS_OWNER, ROLES.BUSINESS_ADMIN, ROLES.CAMPAIGN_MANAGER], sourceType: 'experiment', sourceRef: row.id, environment: row.environment });
        out.push(row.id);
      }
      return out;
    },

    /** Assignments of calls that no longer exist (purged by retention) carry nothing worth keeping. */
    async prune(businessId) {
      const orphans = assignments.find((x) => x.business_id === businessId && !db.table('calls').get(x.call_id));
      if (!orphans.length) return 0;
      await db.transaction(async () => { for (const a of orphans) assignments.delete(a.id); });
      return orphans.length;
    },
    limits: EXPERIMENT_LIMITS,
  };
  return service;
}
