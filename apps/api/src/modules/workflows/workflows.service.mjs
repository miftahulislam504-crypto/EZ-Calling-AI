import {
  AppError, CONDITION_FIELDS, INBOUND_EVENTS, LANGUAGE_CODES, NODE_TYPES, OPERATORS, ROLES, SCHEDULE_MODES, TRIGGER_TYPES, VARIABLE_HELP, WORKFLOW_LIMITS, WORKFLOW_PURPOSES, WORKFLOW_SCHEMA_VERSION, WORKFLOW_TEMPLATES, WORKFLOW_VARIABLES,
  autoLayout, describeRule, emptyDefinition, explore, newId, semanticHash, simulate, templateByKey, validateDefinition, validateRule,
} from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';
import { createWorkflowRuntime } from './workflows.runtime.mjs';
import { createWorkflowAnalytics } from './workflows.analytics.mjs';
import { nextScheduleMs } from './workflows.context.mjs';

const SEGMENT_FIELDS = ['customer.language', 'customer.consent_transactional', 'customer.consent_promotional', 'customer.suppressed', 'customer.order_count', 'previous_call.outcome'];
const eventTypes = Object.keys(INBOUND_EVENTS);

/** Plain-English one-liner for a trigger, shown in lists. */
export function describeTrigger(config = {}) {
  switch (config.trigger) {
    case 'api_event': return `When your system sends ${config.eventType ?? 'an event'}`;
    case 'inbound_webhook': return `When a connected system sends ${config.eventName ?? 'an event'}`;
    case 'order_status': return `When an order ${config.from ? `moves from ${config.from} to` : 'becomes'} ${config.to ?? '...'}`;
    case 'schedule': return config.mode === 'once' ? `Once, at ${String(config.at ?? '').replace('T', ' ')}` : config.mode === 'weekly' ? `Every week at ${config.time ?? '...'}` : `Every day at ${config.time ?? '...'}`;
    case 'payment_due': return `${Math.abs(config.offsetMinutes ?? 0)} minutes ${(config.offsetMinutes ?? 0) <= 0 ? 'before' : 'after'} a payment is due`;
    case 'manual': return 'When a person starts it';
    default: return 'No trigger chosen';
  }
}

/**
 * Workflow definitions (plan 4.5, 20 Phase 5): an editable draft, immutable published versions, the checks that must pass before publishing, customer
 * segments and a template library. The execution side is workflows.runtime.mjs; the pure engine is packages/workflow-engine.
 */
export function createWorkflowsService(core) {
  const { db, clock, services, queue, config } = core;
  const store = {
    defs: db.table('workflow_definitions'), versions: db.table('workflow_versions'), execs: db.table('workflow_executions'), steps: db.table('workflow_steps'), segments: db.table('workflow_segments'),
  };
  const { defs, versions, execs, steps, segments } = store;
  const runtime = createWorkflowRuntime(core, store);
  const analytics = createWorkflowAnalytics(core, store);
  const now = () => clock.now().toISOString();

  const getDef = (businessId, id) => { const row = defs.get(id); if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Workflow not found'); return row; };
  const activeRuns = (id) => execs.count((e) => e.definition_id === id && !['COMPLETED', 'FAILED', 'CANCELLED'].includes(e.status));
  const triggerConfig = (definition) => definition.nodes.find((n) => n.type === 'trigger')?.config ?? {};
  const segmentName = (businessId) => (id) => segments.get(id)?.name ?? 'a deleted segment';

  const simulationOf = (d) => (d.last_simulation ? { ...d.last_simulation, current: d.last_simulation.hash === d.draft_hash } : null);
  const toPublic = (d) => {
    const active = d.active_version_id ? versions.get(d.active_version_id) : null;
    return {
      id: d.id, environment: d.environment, name: d.name, description: d.description, purpose: d.purpose, status: d.status, templateKey: d.template_key,
      draftRevision: d.draft_revision, draftHash: d.draft_hash, publishedVersion: d.published_version, activeVersionId: d.active_version_id, campaignId: d.campaign_id,
      hasUnpublishedChanges: !active || active.hash !== d.draft_hash, trigger: describeTrigger(triggerConfig(d.draft)), nodeCount: d.draft.nodes.length, activeRuns: activeRuns(d.id),
      lastSimulation: simulationOf(d), nextRunAt: d.next_schedule_at, createdAt: d.created_at, updatedAt: d.updated_at, archivedAt: d.archived_at,
    };
  };
  const toPublicVersion = (v, { withDefinition = false } = {}) => ({ id: v.id, version: v.version, hash: v.hash, note: v.note, simulation: v.simulation, publishedBy: v.published_by, publishedAt: v.published_at, nodeCount: v.definition.nodes.length, trigger: describeTrigger(triggerConfig(v.definition)), ...(withDefinition ? { definition: v.definition } : {}) });

  /** Checks that need the workspace: segments, approved templates, provider accounts, notification roles. */
  function workspaceIssues(businessId, environment, definition) {
    const issues = [];
    const walk = (rule, nodeId) => {
      if (!rule) return;
      if (rule.all) rule.all.forEach((r) => walk(r, nodeId)); else if (rule.any) rule.any.forEach((r) => walk(r, nodeId)); else if (rule.not) walk(rule.not, nodeId);
      else if (['in_segment', 'not_in_segment'].includes(rule.op) && segments.get(rule.value)?.business_id !== businessId) issues.push({ level: 'error', code: 'segment_missing', nodeId, message: 'A condition refers to a customer segment that does not exist' });
    };
    for (const n of definition.nodes) {
      if (n.type === 'condition') walk(n.config?.rule, n.id);
      if (n.type === 'trigger') { walk(n.config?.filter, n.id); if (n.config?.trigger === 'schedule' && n.config.audience?.kind === 'segment' && segments.get(n.config.audience.segmentId)?.business_id !== businessId) issues.push({ level: 'error', code: 'segment_missing', nodeId: n.id, message: 'The schedule refers to a customer segment that does not exist' }); }
      if (n.type === 'send_message') {
        const t = services.messaging.getTemplate(businessId, n.config?.templateId);
        if (n.config?.templateId && !t) issues.push({ level: 'error', code: 'template_missing', nodeId: n.id, message: 'The message template does not exist' });
        else if (t && t.status !== 'approved') issues.push({ level: 'error', code: 'template_not_approved', nodeId: n.id, message: `The template "${t.name}" is not approved yet. Approve it under Messages first` });
        else if (t && t.channel !== n.config.channel) issues.push({ level: 'error', code: 'template_channel', nodeId: n.id, message: `The template "${t.name}" is a ${t.channel.toUpperCase()} template` });
        if (environment === 'live' && !services.messaging.adapterFor('live')) issues.push({ level: 'warning', code: 'no_live_messaging_provider', nodeId: n.id, message: 'No live SMS or WhatsApp provider is connected yet, so this message will be blocked until one is' });
      }
      if (n.type === 'place_call' && n.config?.providerAccountId) {
        const a = db.table('provider_accounts').get(n.config.providerAccountId);
        if (!a || a.business_id !== businessId || a.environment !== environment) issues.push({ level: 'error', code: 'provider_missing', nodeId: n.id, message: 'The chosen voice provider account does not exist in this environment' });
      }
    }
    return issues;
  }

  function validateAll(d) {
    const base = validateDefinition(d.draft, { eventTypes, roles: Object.values(ROLES), languages: LANGUAGE_CODES });
    const extra = workspaceIssues(d.business_id, d.environment, d.draft);
    const issues = [...base.issues, ...extra];
    const errors = issues.filter((i) => i.level === 'error').length;
    return { ok: errors === 0, issues, scopes: base.scopes, stats: { ...base.stats, errors, warnings: issues.length - errors } };
  }

  function readiness(d) {
    const checks = [];
    const hasCall = d.draft.nodes.some((n) => n.type === 'place_call');
    if (hasCall) {
      const accounts = services.providers.list(d.business_id).filter((a) => a.environment === d.environment && a.status === 'active');
      checks.push({ id: 'provider', ok: accounts.length > 0, text: accounts.length ? `${accounts.length} active voice provider account${accounts.length === 1 ? '' : 's'} in ${d.environment}` : `Add and activate a ${d.environment === 'test' ? 'sandbox' : 'live'} voice provider account under Integrations` });
    }
    const t = triggerConfig(d.draft);
    if (t.trigger === 'schedule') {
      const next = nextScheduleMs(t, services.businesses.get(d.business_id).timezone, clock.nowMs() - 15 * 60_000);
      checks.push({ id: 'schedule', ok: next !== null, text: next ? `Next run ${new Date(next).toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'The scheduled time has already passed' });
    }
    const version = d.active_version_id ? versions.get(d.active_version_id) : null;
    const confirms = version?.definition.nodes.some((n) => n.type === 'update_order' && ['start_confirmation', 'confirm'].includes(n.config?.action));
    if (confirms) {
      const legacy = db.table('campaigns').findOne((c) => c.business_id === d.business_id && c.environment === d.environment && c.kind === 'order_confirmation' && c.status === 'active');
      checks.push({ id: 'legacy_campaign', ok: !legacy, text: legacy ? 'The built-in order confirmation campaign is active in this environment. Pause it first, otherwise customers would be called twice' : 'The built-in order confirmation campaign is not active here' });
    }
    const transfers = d.draft.nodes.filter((n) => n.type === 'agent_transfer');
    if (transfers.length) {
      const own = transfers.some((n) => n.config?.transferNumber);
      const shared = db.table('campaigns').findOne((c) => c.business_id === d.business_id && c.environment === d.environment && c.kind === 'order_confirmation' && c.transfer_number);
      const agents = services.agents.counts(d.business_id);
      const ok = own || Boolean(shared) || (agents.total ?? 0) > 0;
      checks.push({ id: 'transfer', ok: true, advice: !ok, text: ok ? 'Agent transfers have a place to go' : 'No agents and no customer care number are set up. A customer who presses for an agent will get a callback request instead' });
    }
    return { ready: checks.every((c) => c.ok), checks };
  }

  const uniqueName = (businessId, environment, base, exceptId = null) => {
    let name = base; let n = 2;
    while (defs.findOne((d) => d.business_id === businessId && d.environment === environment && d.name === name && d.id !== exceptId)) { name = `${base} (${n})`; n += 1; }
    return name;
  };

  function insertDef({ businessId, actorUser, environment, name, description, purpose, definition, templateKey = null }) {
    const stamp = now();
    return defs.insert({
      id: newId(), business_id: businessId, environment, name, description: description ?? null, purpose, status: 'draft', draft: definition, draft_revision: 1, draft_hash: semanticHash(definition), last_simulation: null,
      active_version_id: null, published_version: 0, campaign_id: null, template_key: templateKey, next_schedule_at: null, last_schedule_at: null, created_by: actorUser.id, created_at: stamp, updated_at: stamp, archived_at: null,
    });
  }

  const service = {
    runtime, analytics,
    // ---- hooks used by other modules
    onEvent: runtime.onEvent, onOrderStatusChanged: runtime.onOrderStatusChanged, onCallEvent: runtime.onCallEvent, confirmsOrders: runtime.confirmsOrders,
    redactCustomer: runtime.redactCustomer, redactOrder: runtime.redactOrder, exportForCustomer: runtime.exportForCustomer, tick: runtime.tick,

    /** Everything the builder needs to draw its palette, forms and condition editor. */
    catalog(businessId) {
      const nodes = Object.values(NODE_TYPES).map((n) => ({
        type: n.type, label: n.label, group: n.group, scope: n.scope, available: n.available, note: n.note ?? null, description: n.description, fields: n.fields, defaults: n.defaults(),
        handles: n.handles(n.defaults()).map((h) => ({ id: h.id, label: h.label, required: h.required, leadsTo: h.leadsTo })), dynamicHandles: n.type === 'dtmf_input' ? 'keys' : null,
      }));
      return {
        schemaVersion: WORKFLOW_SCHEMA_VERSION, limits: WORKFLOW_LIMITS, purposes: WORKFLOW_PURPOSES, triggers: Object.entries(TRIGGER_TYPES).map(([id, t]) => ({ id, ...t })), scheduleModes: SCHEDULE_MODES,
        nodes, conditionFields: CONDITION_FIELDS, segmentFields: SEGMENT_FIELDS, operators: Object.entries(OPERATORS).map(([id, o]) => ({ id, label: o.label, types: o.types, arity: /** @type {any} */ (o).arity ?? 1 })),
        variables: WORKFLOW_VARIABLES.map((id) => ({ id, help: VARIABLE_HELP[id] })), eventTypes, roles: Object.values(ROLES),
        segments: service.listSegments(businessId).items.map((s) => ({ id: s.id, name: s.name })), messageTemplates: services.messaging.listTemplates(businessId, { status: 'approved' }).map((t) => ({ id: t.id, name: t.name, channel: t.channel })),
        providerAccounts: services.providers.list(businessId).filter((a) => a.status === 'active').map((a) => ({ id: a.id, name: a.name ?? a.provider, environment: a.environment })),
      };
    },

    templates() { return WORKFLOW_TEMPLATES.map((t) => { const d = t.build(); return { key: t.key, name: t.name, useCase: t.useCase, description: t.description, purpose: t.purpose, trigger: t.trigger, requires: t.requires, nodeCount: d.nodes.length }; }); },
    templatePreview(key) { const t = templateByKey(key); if (!t) throw new AppError('NOT_FOUND', 'Template not found'); return t.build(); },

    /** @param {string} businessId @param {{ environment?: string, status?: string }} [query] */
    list(businessId, { environment, status } = {}) {
      const rows = defs.find((d) => d.business_id === businessId && (!environment || d.environment === environment) && (status ? d.status === status : d.status !== 'archived')).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return { items: rows.map(toPublic) };
    },

    get(businessId, id) {
      const d = getDef(businessId, id);
      return { workflow: toPublic(d), definition: d.draft, validation: validateAll(d), readiness: readiness(d), versions: versions.find((v) => v.definition_id === id).sort((a, b) => b.version - a.version).map((v) => toPublicVersion(v)) };
    },

    async create({ businessId, actorUser, environment, name, description, purpose, templateKey }) {
      return db.transaction(async () => {
        let definition; let finalPurpose = purpose ?? 'transactional'; let finalDescription = description;
        if (templateKey) {
          const t = templateByKey(templateKey);
          if (!t) throw new AppError('NOT_FOUND', 'Template not found');
          definition = t.build(); finalPurpose = purpose ?? t.purpose; finalDescription = description ?? t.description;
        } else definition = autoLayout(emptyDefinition());
        const row = insertDef({ businessId, actorUser, environment, name: uniqueName(businessId, environment, name), description: finalDescription, purpose: finalPurpose, definition, templateKey: templateKey ?? null });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'workflow.created', targetType: 'workflow', targetId: row.id, metadata: { environment, template: templateKey ?? null } });
        return service.get(businessId, row.id);
      });
    },

    /** Phase 8 part 4: a workflow created from a shared definition (a marketplace install). It is a draft like any other and must pass the usual checks before it can be published. */
    async createFromDefinition({ businessId, actorUser, environment, name, description, purpose, definition, source }) {
      return db.transaction(async () => {
        const row = insertDef({ businessId, actorUser, environment, name: uniqueName(businessId, environment, name), description, purpose, definition: autoLayout(structuredClone(definition)), templateKey: source ?? null });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'workflow.created', targetType: 'workflow', targetId: row.id, metadata: { environment, template: null, source: source ?? null } });
        return service.get(businessId, row.id);
      });
    },

    async duplicate({ businessId, actorUser, id, name, environment }) {
      return db.transaction(async () => {
        const src = getDef(businessId, id);
        const env = environment ?? src.environment;
        const row = insertDef({ businessId, actorUser, environment: env, name: uniqueName(businessId, env, name ?? `${src.name} copy`), description: src.description, purpose: src.purpose, definition: structuredClone(src.draft), templateKey: src.template_key });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'workflow.duplicated', targetType: 'workflow', targetId: row.id, metadata: { from: id } });
        return service.get(businessId, row.id);
      });
    },

    /**
     * Save the draft. `revision` is the revision the editor loaded: when someone else saved in between the save is refused, so two people editing
     * the same workflow never overwrite each other silently. A draft may be saved while invalid; publishing is what needs a clean draft.
     */
    async saveDraft({ businessId, actorUser, id, revision, definition, name, description, purpose }) {
      return db.transaction(async () => {
        const d = getDef(businessId, id);
        if (d.status === 'archived') throw new AppError('CONFLICT', 'An archived workflow cannot be edited. Restore it first');
        if (revision !== d.draft_revision) throw new AppError('CONFLICT', 'Someone saved a newer version of this draft. Reload it before saving', { details: [{ path: 'revision', message: `the current revision is ${d.draft_revision}` }] });
        const next = { updated_at: now() };
        if (definition) {
          if (definition.schemaVersion !== WORKFLOW_SCHEMA_VERSION) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'definition.schemaVersion', message: `must be ${WORKFLOW_SCHEMA_VERSION}` }] });
          const hash = semanticHash(definition);
          if (hash !== d.draft_hash) Object.assign(next, { draft_revision: d.draft_revision + 1 });
          Object.assign(next, { draft: definition, draft_hash: hash });
        }
        if (name !== undefined) next.name = uniqueName(businessId, d.environment, name, d.id);
        if (description !== undefined) next.description = description || null;
        if (purpose !== undefined && purpose !== d.purpose) { next.purpose = purpose; next.draft_revision = (next.draft_revision ?? d.draft_revision) + 1; }
        // saving the draft never changes what is running: runs use published versions
        const updated = defs.update(id, next);
        return { workflow: toPublic(updated), validation: validateAll(updated), definition: updated.draft };
      });
    },

    validate(businessId, id) { const d = getDef(businessId, id); return { validation: validateAll(d), readiness: readiness(d) }; },

    /** Play the draft on a virtual clock with a scenario you choose. Nothing is dialled, saved or sent. */
    async simulate({ businessId, id, scenario }) {
      const d = getDef(businessId, id);
      const validation = validateAll(d);
      if (!validation.ok) return { ok: false, validation };
      const run = await simulate({ definition: d.draft, scenario });
      return { ok: run.ok, validation, run };
    },

    /** Walk every path the draft can take. This is the gate before publishing: the result is kept against the draft it was run on. */
    async runChecks({ businessId, actorUser, id }) {
      const d = getDef(businessId, id);
      const validation = validateAll(d);
      if (!validation.ok) return { ok: false, validation, checks: null };
      const x = await explore({ definition: d.draft });
      const ok = x.failureCount === 0 && x.unvisited.length === 0;
      const summary = { hash: d.draft_hash, ok, at: now(), paths: x.paths, truncated: x.truncated, failureCount: x.failureCount, failures: x.failures.slice(0, 5), coverage: x.coverage, unvisited: x.unvisited, outcomes: x.outcomes, longestMs: x.longestMs };
      const updated = await db.transaction(async () => defs.update(id, { last_simulation: summary, updated_at: now() }));
      void actorUser;
      return { ok, validation, checks: summary, workflow: toPublic(updated), sample: x.sample };
    },

    /**
     * Publish the draft as the next immutable version. Refused unless the draft validates and its path check passed on exactly this draft (plan 4.5:
     * validation, test simulation and versioning are mandatory). New runs use the new version; runs already going keep the version they started on.
     */
    async publish({ businessId, actorUser, id, note, activate = false }) {
      return db.transaction(async () => {
        const d = getDef(businessId, id);
        if (d.status === 'archived') throw new AppError('CONFLICT', 'Restore the workflow before publishing');
        const validation = validateAll(d);
        if (!validation.ok) throw new AppError('VALIDATION_FAILED', 'Fix the problems in the workflow before publishing', { details: validation.issues.filter((i) => i.level === 'error').slice(0, 20).map((i) => ({ path: i.nodeId ?? 'workflow', message: i.message })) });
        const sim = d.last_simulation;
        if (!sim || sim.hash !== d.draft_hash) throw new AppError('CONFLICT', 'Run the checks on the current draft before publishing. The draft changed since the last check');
        if (!sim.ok) throw new AppError('CONFLICT', 'The last check found problems. Fix them and run the checks again');
        const active = d.active_version_id ? versions.get(d.active_version_id) : null;
        if (active && active.hash === d.draft_hash) throw new AppError('CONFLICT', `Nothing has changed since version ${active.version}`);
        const stamp = now();
        const version = versions.insert({ id: newId(), business_id: businessId, definition_id: id, version: d.published_version + 1, definition: structuredClone(d.draft), hash: d.draft_hash, note: note ?? null, simulation: { paths: sim.paths, coverage: sim.coverage, outcomes: sim.outcomes, truncated: sim.truncated }, published_by: actorUser.id, published_at: stamp });
        let status = d.status === 'active' ? 'active' : 'paused';
        if (activate) {
          const r = readiness({ ...d, active_version_id: version.id });
          if (!r.ready) throw new AppError('CONFLICT', r.checks.find((c) => !c.ok).text);
          status = 'active';
        }
        let updated = defs.update(id, { active_version_id: version.id, published_version: version.version, status, updated_at: stamp });
        if (status === 'active') service._afterActivation(updated);
        updated = defs.get(id);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'workflow.published', targetType: 'workflow', targetId: id, metadata: { version: version.version, hash: version.hash, activated: status === 'active', note: note ?? null } });
        return { workflow: toPublic(updated), version: toPublicVersion(version) };
      });
    },

    /** After a workflow becomes active: its campaign switches on and a scheduled trigger gets its first run time. */
    _afterActivation(d) {
      const version = versions.get(d.active_version_id);
      runtime.ensureCampaign(defs.get(d.id));
      const t = triggerConfig(version.definition);
      if (t.trigger === 'schedule') {
        const next = nextScheduleMs(t, services.businesses.get(d.business_id).timezone, clock.nowMs() - 15 * 60_000);
        defs.update(d.id, { next_schedule_at: next ? new Date(next).toISOString() : null });
      } else defs.update(d.id, { next_schedule_at: null });
      runtime.kick();
    },

    async setStatus({ businessId, actorUser, id, status }) {
      return db.transaction(async () => {
        const d = getDef(businessId, id);
        if (d.status === status) return { workflow: toPublic(d) };
        if (status === 'active') {
          if (!d.active_version_id) throw new AppError('CONFLICT', 'Publish the workflow before activating it');
          if (d.status === 'archived') throw new AppError('CONFLICT', 'Restore the workflow first');
          const r = readiness(d);
          if (!r.ready) throw new AppError('CONFLICT', r.checks.find((c) => !c.ok).text);
        }
        if (status === 'paused' && d.status === 'archived') { /* restore */ }
        const patch = { status, updated_at: now() };
        if (status === 'archived') Object.assign(patch, { archived_at: now(), next_schedule_at: null });
        if (d.status === 'archived' && status !== 'archived') patch.archived_at = null;
        const updated = defs.update(id, patch);
        let stopped = 0;
        if (status === 'archived') stopped = runtime.cancelAllFor(id, 'workflow_archived');
        if (updated.campaign_id) runtime.ensureCampaign(updated);
        if (status === 'active') service._afterActivation(updated);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: `workflow.${status === 'active' ? 'activated' : status === 'paused' ? (d.status === 'archived' ? 'restored' : 'paused') : 'archived'}`, targetType: 'workflow', targetId: id, metadata: { environment: d.environment, runsStopped: stopped } });
        return { workflow: toPublic(defs.get(id)), runsStopped: stopped };
      });
    },

    listVersions(businessId, id) { getDef(businessId, id); return { items: versions.find((v) => v.definition_id === id).sort((a, b) => b.version - a.version).map((v) => toPublicVersion(v)) }; },
    getVersion(businessId, id, versionId) {
      getDef(businessId, id); const v = versions.get(versionId);
      if (!v || v.definition_id !== id) throw new AppError('NOT_FOUND', 'Version not found');
      return { version: toPublicVersion(v, { withDefinition: true }) };
    },

    /** Copy an older version into the draft to edit it. Nothing running changes. */
    async useVersionAsDraft({ businessId, actorUser, id, versionId }) {
      return db.transaction(async () => {
        const d = getDef(businessId, id); const v = versions.get(versionId);
        if (!v || v.definition_id !== id) throw new AppError('NOT_FOUND', 'Version not found');
        if (d.status === 'archived') throw new AppError('CONFLICT', 'Restore the workflow first');
        defs.update(id, { draft: structuredClone(v.definition), draft_hash: v.hash, draft_revision: d.draft_revision + 1, last_simulation: null, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'workflow.draft_loaded_from_version', targetType: 'workflow', targetId: id, metadata: { version: v.version } });
        return service.get(businessId, id);
      });
    },

    /** Make an older version the one new runs use. The version was already tested when it was published, so no new check is needed. */
    async rollback({ businessId, actorUser, id, versionId }) {
      return db.transaction(async () => {
        const d = getDef(businessId, id); const v = versions.get(versionId);
        if (!v || v.definition_id !== id) throw new AppError('NOT_FOUND', 'Version not found');
        if (d.active_version_id === v.id) throw new AppError('CONFLICT', `Version ${v.version} is already the active version`);
        if (d.status === 'archived') throw new AppError('CONFLICT', 'Restore the workflow first');
        const updated = defs.update(id, { active_version_id: v.id, updated_at: now() });
        if (updated.status === 'active') service._afterActivation(updated);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'workflow.rolled_back', targetType: 'workflow', targetId: id, metadata: { toVersion: v.version, from: d.active_version_id } });
        return { workflow: toPublic(defs.get(id)), version: toPublicVersion(v) };
      });
    },

    /** Copy the active test version to the live environment as a new draft. It still has to be checked and published there. */
    async promote({ businessId, actorUser, id, replaceDraft = false }) {
      return db.transaction(async () => {
        const src = getDef(businessId, id);
        if (src.environment !== 'test') throw new AppError('CONFLICT', 'Only a test workflow can be promoted to live');
        if (!src.active_version_id) throw new AppError('CONFLICT', 'Publish the test workflow first');
        const v = versions.get(src.active_version_id);
        const existing = defs.findOne((d) => d.business_id === businessId && d.environment === 'live' && d.name === src.name && d.status !== 'archived');
        if (existing) {
          if (!replaceDraft) throw new AppError('CONFLICT', 'A live workflow with this name exists. Promote again and choose to replace its draft', { details: [{ path: 'replaceDraft', message: 'set replaceDraft to true to overwrite the live draft' }] });
          defs.update(existing.id, { draft: structuredClone(v.definition), draft_hash: v.hash, draft_revision: existing.draft_revision + 1, last_simulation: null, updated_at: now() });
          await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'workflow.promoted', targetType: 'workflow', targetId: existing.id, metadata: { from: id, replaced: true } });
          return service.get(businessId, existing.id);
        }
        const row = insertDef({ businessId, actorUser, environment: 'live', name: src.name, description: src.description, purpose: src.purpose, definition: structuredClone(v.definition), templateKey: src.template_key });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'workflow.promoted', targetType: 'workflow', targetId: row.id, metadata: { from: id, replaced: false } });
        return service.get(businessId, row.id);
      });
    },

    // ---- runs
    startManual: runtime.startManual, cancelRun: runtime.cancel,
    listRuns(businessId, query = {}) {
      const rows = execs.find((e) => e.business_id === businessId && (!query.workflowId || e.definition_id === query.workflowId) && (!query.environment || e.environment === query.environment) && (!query.status || e.status === query.status) && (!query.outcome || e.outcome === query.outcome) && (!query.customerId || e.customer_id === query.customerId));
      const page = paginateNewest(rows, query, (r) => r.started_at);
      return { items: page.items.map((e) => service._publicRun(e)), nextCursor: page.nextCursor };
    },
    _publicRun(e) {
      const def = defs.get(e.definition_id);
      return { id: e.id, workflowId: e.definition_id, workflowName: def?.name ?? null, environment: e.environment, version: e.version, status: e.status, trigger: e.trigger_type, subjectType: e.subject_type, orderId: e.order_id, currentNodeId: e.current_node_id, waitUntil: e.wait_until, outcome: e.outcome, error: e.error, stepCount: e.step_count, callId: e.call_id, startedAt: e.started_at, completedAt: e.completed_at };
    },
    getRun(businessId, id) {
      const e = execs.get(id);
      if (!e || e.business_id !== businessId) throw new AppError('NOT_FOUND', 'Run not found');
      const version = versions.get(e.version_id);
      const order = e.order_id ? services.orders.get(businessId, e.order_id) : null;
      const log = steps.find((s) => s.execution_id === id).sort((a, b) => a.seq - b.seq).map((s) => ({ seq: s.seq, nodeId: s.node_id, nodeType: s.node_type, label: version.definition.nodes.find((n) => n.id === s.node_id)?.label ?? s.node_id, handle: s.handle, status: s.status, detail: s.detail, callId: s.call_id, occurredAt: s.occurred_at }));
      return { run: service._publicRun(e), order: order ? { id: order.id, externalId: order.external_order_id, status: order.status } : null, steps: log, definition: version.definition, calls: (e.context.callIds ?? []) };
    },

    // ---- segments
    listSegments(businessId) { return { items: segments.find((s) => s.business_id === businessId).sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ id: s.id, name: s.name, description: s.description, rule: s.rule, summary: describeRule(s.rule), createdAt: s.created_at, updatedAt: s.updated_at })) }; },
    _checkSegmentRule(rule) {
      const errors = validateRule(rule, { path: 'rule' });
      const walk = (r) => { if (r.all) r.all.forEach(walk); else if (r.any) r.any.forEach(walk); else if (r.not) walk(r.not); else if (r.field && !SEGMENT_FIELDS.includes(r.field)) errors.push({ path: 'rule', message: `${r.field} cannot be used in a segment. Use customer facts and earlier call results` }); };
      if (!errors.length) walk(rule);
      if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
    },
    async createSegment({ businessId, actorUser, name, description, rule }) {
      service._checkSegmentRule(rule);
      return db.transaction(async () => {
        if (segments.findOne((s) => s.business_id === businessId && s.name === name)) throw new AppError('CONFLICT', 'A segment with this name already exists');
        const stamp = now(); const row = segments.insert({ id: newId(), business_id: businessId, name, description: description ?? null, rule, created_by: actorUser.id, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'segment.created', targetType: 'workflow_segment', targetId: row.id, metadata: { name } });
        return service.listSegments(businessId).items.find((s) => s.id === row.id);
      });
    },
    async updateSegment({ businessId, actorUser, id, patch }) {
      if (patch.rule) service._checkSegmentRule(patch.rule);
      return db.transaction(async () => {
        const row = segments.get(id); if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Segment not found');
        if (patch.name && patch.name !== row.name && segments.findOne((s) => s.business_id === businessId && s.name === patch.name)) throw new AppError('CONFLICT', 'A segment with this name already exists');
        segments.update(id, { ...(patch.name ? { name: patch.name } : {}), ...(patch.description !== undefined ? { description: patch.description } : {}), ...(patch.rule ? { rule: patch.rule } : {}), updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'segment.updated', targetType: 'workflow_segment', targetId: id, metadata: { fields: Object.keys(patch) } });
        return service.listSegments(businessId).items.find((s) => s.id === id);
      });
    },
    async deleteSegment({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const row = segments.get(id); if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Segment not found');
        const using = defs.find((d) => d.business_id === businessId && d.status !== 'archived' && (JSON.stringify(d.draft).includes(id) || (d.active_version_id && JSON.stringify(versions.get(d.active_version_id).definition).includes(id))));
        if (using.length) throw new AppError('CONFLICT', `This segment is used by ${using.map((d) => `"${d.name}"`).join(', ')}. Remove it there first`);
        segments.delete(id);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'segment.deleted', targetType: 'workflow_segment', targetId: id, metadata: { name: row.name } });
        return { deleted: true };
      });
    },
    /** How many customers a rule matches today, with a few masked examples. */
    /** Does a customer match a saved segment rule? Read-only, used by the insight views. */
    segmentMatches(businessId, customer, rule) { return runtime.segmentMatches(businessId, customer, rule); },

    previewSegment(businessId, rule) {
      service._checkSegmentRule(rule);
      const examples = []; let total = 0;
      for (const c of db.table('customers').find((x) => x.business_id === businessId && !String(x.phone).startsWith('erased:'))) {
        if (!runtime.segmentMatches(businessId, c, rule)) continue;
        total += 1; if (examples.length < 5) examples.push({ id: c.id, name: c.name });
      }
      return { total, examples };
    },

    /** Start workers: the tick that moves waiting runs, and the periodic trigger. */
    async start() {
      queue.process('workflows.tick', async () => { await runtime.tick(); });
      await queue.repeat('workflows.tick', config.workflows?.tickIntervalMs ?? 15_000);
    },
  };
  return service;
}
