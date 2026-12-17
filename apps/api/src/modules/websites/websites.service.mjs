import { AppError, generateSigningSecret, newId, secretHint } from '../../common/platform.mjs';

const HOUR_MS = 3_600_000;

/** Registered websites and apps (plan section 4.2). A website owns API keys and webhook endpoints, and may require signed inbound requests. */
export function createWebsitesService(core) {
  const { db, clock, services } = core;
  const table = db.table('websites');
  const now = () => clock.now().toISOString();
  const secretBox = () => core.secretBox;
  const context = (id) => `website:${id}:signing`;

  const service = {
    get: (businessId, websiteId) => { const row = table.get(websiteId); return row && row.business_id === businessId ? row : null; },

    toPublic: (row) => ({
      id: row.id, name: row.name, kind: row.kind, baseUrl: row.base_url, status: row.status, requireSignedEvents: row.require_signed_events,
      signingHint: row.signing_hint, previousSigningSecretExpiresAt: row.previous_signing_expires_at && row.previous_signing_expires_at > now() ? row.previous_signing_expires_at : null,
      createdAt: row.created_at, updatedAt: row.updated_at,
    }),

    list(businessId) {
      return table.find((w) => w.business_id === businessId).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((row) => ({
        ...service.toPublic(row),
        activeKeys: services.apikeys.countForWebsite(row.id),
        endpoints: services.webhooks.countForWebsite(row.id),
        lastEventAt: services.events.lastEventAt(row.business_id, row.id),
      }));
    },

    async create({ businessId, actorUser, name, kind, baseUrl, requireSignedEvents }) {
      return db.transaction(async () => {
        services.billing.assertLimit(businessId, 'websites', 1);
        const id = newId();
        const secret = generateSigningSecret();
        const stamp = now();
        let row;
        try {
          row = table.insert({
            id, business_id: businessId, name, kind: kind ?? 'website', base_url: baseUrl ?? null, status: 'active', require_signed_events: Boolean(requireSignedEvents),
            signing_secret_sealed: secretBox().seal(secret, context(id)), signing_hint: secretHint(secret), previous_signing_secret_sealed: null, previous_signing_expires_at: null,
            created_by: actorUser.id, created_at: stamp, updated_at: stamp,
          });
        } catch (error) {
          if (error instanceof AppError && error.code === 'CONFLICT') throw new AppError('CONFLICT', 'A website with this name already exists in the workspace');
          throw error;
        }
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'website.created', targetType: 'website', targetId: id, metadata: { name, kind: row.kind, requireSignedEvents: row.require_signed_events } });
        return { website: service.toPublic(row), signingSecret: secret };
      });
    },

    async update({ businessId, websiteId, actorUser, patch }) {
      return db.transaction(async () => {
        const row = service.get(businessId, websiteId);
        if (!row) throw new AppError('NOT_FOUND', 'Website not found');
        const next = {};
        if (patch.name !== undefined) next.name = patch.name;
        if (patch.kind !== undefined) next.kind = patch.kind;
        if (patch.baseUrl !== undefined) next.base_url = patch.baseUrl || null;
        if (patch.status !== undefined) next.status = patch.status;
        if (patch.requireSignedEvents !== undefined) next.require_signed_events = patch.requireSignedEvents;
        let updated;
        try { updated = table.update(websiteId, { ...next, updated_at: now() }); } catch (error) {
          if (error instanceof AppError && error.code === 'CONFLICT') throw new AppError('CONFLICT', 'A website with this name already exists in the workspace');
          throw error;
        }
        const changed = Object.fromEntries(Object.keys(next).filter((k) => row[k] !== next[k]).map((k) => [k, { from: row[k], to: next[k] }]));
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: patch.status && patch.status !== row.status ? `website.${patch.status === 'disabled' ? 'disabled' : 'enabled'}` : 'website.updated', targetType: 'website', targetId: websiteId, metadata: { changed } });
        return service.toPublic(updated);
      });
    },

    /** New signing secret; the previous one stays valid until the grace period ends so the website can deploy the change. */
    async rotateSigningSecret({ businessId, websiteId, actorUser, graceHours }) {
      return db.transaction(async () => {
        const row = service.get(businessId, websiteId);
        if (!row) throw new AppError('NOT_FOUND', 'Website not found');
        const secret = generateSigningSecret();
        const updated = table.update(websiteId, {
          signing_secret_sealed: secretBox().seal(secret, context(websiteId)), signing_hint: secretHint(secret),
          previous_signing_secret_sealed: graceHours > 0 ? row.signing_secret_sealed : null,
          previous_signing_expires_at: graceHours > 0 ? new Date(clock.nowMs() + graceHours * HOUR_MS).toISOString() : null, updated_at: now(),
        });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'website.signing_secret_rotated', targetType: 'website', targetId: websiteId, metadata: { graceHours } });
        return { website: service.toPublic(updated), signingSecret: secret };
      });
    },

    /** Secrets that currently verify inbound signatures: the current one and, during rotation, the previous one. */
    signingSecrets(website) {
      const list = [secretBox().open(website.signing_secret_sealed, context(website.id))];
      if (website.previous_signing_secret_sealed && website.previous_signing_expires_at > now()) list.push(secretBox().open(website.previous_signing_secret_sealed, context(website.id)));
      return list;
    },
  };
  return service;
}
