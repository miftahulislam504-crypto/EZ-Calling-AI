import { AppError, DEFAULT_API_KEY_SCOPES, generateApiKey, hashApiKey, newId, parseApiKey, safeEqual } from '../../common/platform.mjs';

const HOUR_MS = 3_600_000;
const MAX_ACTIVE_KEYS = 20;
const TOUCH_EVERY_MS = 60_000;

/**
 * API keys (plan section 4.2): issue, revoke, rotate, authenticate and meter.
 * Only the SHA-256 hash of a key is stored; the full key is returned once. Authentication failures are indistinguishable
 * to the caller (missing, malformed, unknown, revoked and expired all answer 401), and repeated failures from one address are rate limited.
 */
export function createApiKeysService(core) {
  const { db, clock, config, metrics, services } = core;
  const keys = db.table('api_keys');
  const usage = db.table('api_usage_hourly');
  const now = () => clock.now().toISOString();
  const authFailures = metrics.counter('api_key_auth_failures_total', 'Failed API key authentications', ['reason']);
  const touched = new Map();
  /** @type {Map<string, { businessId: string, keyId: string, environment: string, hourStart: string, requests: number, accepted: number, rejected: number, rate_limited: number, errors: number }>} */
  const buffer = new Map();

  const hourStart = () => new Date(Math.floor(clock.nowMs() / HOUR_MS) * HOUR_MS).toISOString();
  const effectiveStatus = (row) => (row.status === 'revoked' ? 'revoked' : row.expires_at && row.expires_at <= now() ? 'expired' : 'active');
  const limitFor = (row) => row.rate_limit_per_minute ?? config.integrations.keyRateLimitPerMinute;
  const inBusiness = (businessId, keyId) => { const row = keys.get(keyId); return row && row.business_id === businessId ? row : null; };

  const service = {
    toPublic: (row) => ({
      id: row.id, websiteId: row.website_id, name: row.name, environment: row.environment, prefix: row.key_prefix, scopes: row.scopes,
      rateLimitPerMinute: limitFor(row), status: effectiveStatus(row), expiresAt: row.expires_at, lastUsedAt: row.last_used_at, lastUsedIp: row.last_used_ip,
      createdAt: row.created_at, revokedAt: row.revoked_at, revokedReason: row.revoked_reason, rotatedFrom: row.rotated_from,
    }),

    countForWebsite: (websiteId) => keys.count((k) => k.website_id === websiteId && effectiveStatus(k) === 'active'),

    /** @param {string} businessId @param {any} [filters] */
    list(businessId, { websiteId, environment, status } = {}) {
      return keys.find((k) => k.business_id === businessId && (!websiteId || k.website_id === websiteId) && (!environment || k.environment === environment))
        .filter((k) => !status || effectiveStatus(k) === status)
        .sort((a, b) => b.created_at.localeCompare(a.created_at)).map(service.toPublic);
    },

    /** @param {any} input */
    async create({ businessId, actorUser, websiteId, name, environment, scopes, expiresInDays, rateLimitPerMinute, rotatedFrom = null }) {
      return db.transaction(async () => {
        const website = services.websites.get(businessId, websiteId);
        if (!website) throw new AppError('NOT_FOUND', 'Website not found');
        if (website.status !== 'active') throw new AppError('CONFLICT', 'This website is disabled');
        services.billing.assertFeature(businessId, 'api_access');
        if (environment === 'live') services.billing.assertLiveAllowed(businessId, 'a live API key');
        const active = keys.count((k) => k.business_id === businessId && k.environment === environment && effectiveStatus(k) === 'active');
        if (active >= MAX_ACTIVE_KEYS) throw new AppError('CONFLICT', `A workspace can have at most ${MAX_ACTIVE_KEYS} active ${environment} keys. Revoke one you no longer use`);
        const generated = generateApiKey(environment);
        const stamp = now();
        const row = keys.insert({
          id: newId(), business_id: businessId, website_id: websiteId, name, environment, key_prefix: generated.prefix, key_hash: generated.hash,
          scopes: scopes ?? [...DEFAULT_API_KEY_SCOPES], rate_limit_per_minute: rateLimitPerMinute ?? null, status: 'active',
          expires_at: expiresInDays ? new Date(clock.nowMs() + expiresInDays * 86_400_000).toISOString() : null,
          last_used_at: null, last_used_ip: null, created_by: actorUser.id, created_at: stamp, revoked_at: null, revoked_reason: null, rotated_from: rotatedFrom,
        });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: rotatedFrom ? 'apikey.rotated_in' : 'apikey.created', targetType: 'api_key', targetId: row.id, metadata: { prefix: row.key_prefix, environment, websiteId, scopes: row.scopes, expiresAt: row.expires_at } });
        return { key: service.toPublic(row), secret: generated.key };
      });
    },

    /** Issue a replacement and let the old key keep working for `graceHours` so the website can switch over without downtime. */
    async rotate({ businessId, keyId, actorUser, graceHours }) {
      return db.transaction(async () => {
        const old = inBusiness(businessId, keyId);
        if (!old || effectiveStatus(old) !== 'active') throw new AppError('NOT_FOUND', 'Active key not found');
        const fresh = await service.create({ businessId, actorUser, websiteId: old.website_id, name: old.name, environment: old.environment, scopes: old.scopes, rateLimitPerMinute: old.rate_limit_per_minute ?? undefined, rotatedFrom: old.id });
        if (graceHours === 0) keys.update(old.id, { status: 'revoked', revoked_at: now(), revoked_reason: 'rotated' });
        else {
          const graceEnds = new Date(clock.nowMs() + graceHours * HOUR_MS).toISOString();
          keys.update(old.id, { expires_at: old.expires_at && old.expires_at < graceEnds ? old.expires_at : graceEnds });
        }
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'apikey.rotated', targetType: 'api_key', targetId: old.id, metadata: { prefix: old.key_prefix, newPrefix: fresh.key.prefix, graceHours } });
        return { ...fresh, previous: service.toPublic(keys.get(old.id)) };
      });
    },

    async revoke({ businessId, keyId, actorUser, reason = 'revoked' }) {
      return db.transaction(async () => {
        const row = inBusiness(businessId, keyId);
        if (!row) throw new AppError('NOT_FOUND', 'Key not found');
        if (row.status === 'revoked') return service.toPublic(row);
        const updated = keys.update(keyId, { status: 'revoked', revoked_at: now(), revoked_reason: reason });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'apikey.revoked', targetType: 'api_key', targetId: keyId, metadata: { prefix: row.key_prefix, reason } });
        return service.toPublic(updated);
      });
    },

    /** Revoke every key of a website (used when the website is disabled by policy or removed). */
    async revokeAllForWebsite({ businessId, websiteId, actorUser, reason }) {
      return db.transaction(async () => {
        let count = 0;
        for (const row of keys.find((k) => k.business_id === businessId && k.website_id === websiteId && k.status === 'active')) {
          keys.update(row.id, { status: 'revoked', revoked_at: now(), revoked_reason: reason });
          count += 1;
        }
        if (count) await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'apikey.revoked_all', targetType: 'website', targetId: websiteId, metadata: { count, reason } });
        return count;
      });
    },

    /**
     * Authenticate a request. Throws 401 for any credential problem (same answer for every cause),
     * 403 for a missing scope, a suspended workspace or a disabled website, and 429 past the key's rate limit.
     */
    async authenticate({ authorization, scope, ip, route }) {
      const limiter = core.limiter;
      const fail = async (reason, extra = {}) => {
        authFailures.inc({ reason });
        const cap = await limiter.check(`apikeyfail:${ip}`, 30);
        if (!cap.allowed) throw new AppError('RATE_LIMITED', undefined, { headers: { 'retry-after': String(cap.retryAfterSeconds) }, details: { retryAfterSeconds: cap.retryAfterSeconds } });
        throw new AppError('UNAUTHENTICATED', 'A valid API key is required', { headers: { 'www-authenticate': 'Bearer realm="voice-automation"' }, ...extra });
      };
      const match = /^Bearer\s+(\S+)$/i.exec(String(authorization ?? ''));
      if (!match) return fail('missing');
      const parsed = parseApiKey(match[1]);
      if (!parsed) return fail('malformed');
      const row = keys.findOne((k) => k.key_prefix === parsed.prefix);
      if (!row || !safeEqual(row.key_hash, hashApiKey(match[1]))) return fail('unknown');
      if (row.status === 'revoked') return fail('revoked');
      if (effectiveStatus(row) === 'expired') return fail('expired');

      const business = services.businesses.get(row.business_id);
      if (!business) return fail('unknown');
      if (business.status === 'suspended') { service.recordUsage(row, 403); throw new AppError('BUSINESS_SUSPENDED'); }
      const website = services.websites.get(row.business_id, row.website_id);
      if (!website || website.status !== 'active') { service.recordUsage(row, 403); throw new AppError('FORBIDDEN', 'The website for this key is disabled'); }
      if (!row.scopes.includes(scope)) { service.recordUsage(row, 403); throw new AppError('FORBIDDEN', 'This API key does not have the required scope', { details: { requiredScope: scope, route } }); }

      const rate = await limiter.check(`key:${row.id}`, limitFor(row));
      if (!rate.allowed) {
        service.recordUsage(row, 429);
        throw new AppError('RATE_LIMITED', undefined, { headers: { 'retry-after': String(rate.retryAfterSeconds), 'ratelimit-limit': String(rate.limit), 'ratelimit-remaining': '0' }, details: { retryAfterSeconds: rate.retryAfterSeconds } });
      }
      if ((touched.get(row.id) ?? 0) + TOUCH_EVERY_MS <= clock.nowMs()) {
        touched.set(row.id, clock.nowMs());
        await db.transaction(async () => { keys.update(row.id, { last_used_at: now(), last_used_ip: ip }); });
      }
      return { key: row, business, website, environment: row.environment, rate };
    },

    /** Synchronous in-memory counter; written to the database in batches (flushUsage). */
    recordUsage(row, status) {
      const hour = hourStart();
      const id = `${row.id}|${hour}`;
      const entry = buffer.get(id) ?? { businessId: row.business_id, keyId: row.id, environment: row.environment, hourStart: hour, requests: 0, accepted: 0, rejected: 0, rate_limited: 0, errors: 0 };
      entry.requests += 1;
      if (status === 429) entry.rate_limited += 1;
      else if (status >= 500) entry.errors += 1;
      else if (status >= 400) entry.rejected += 1;
      else entry.accepted += 1;
      buffer.set(id, entry);
    },

    async flushUsage() {
      if (buffer.size === 0) return 0;
      const entries = [...buffer.values()];
      buffer.clear();
      await db.transaction(async () => {
        for (const e of entries) {
          const existing = usage.findOne((u) => u.api_key_id === e.keyId && u.hour_start === e.hourStart);
          if (existing) {
            usage.update(existing.id, { requests: existing.requests + e.requests, accepted: existing.accepted + e.accepted, rejected: existing.rejected + e.rejected, rate_limited: existing.rate_limited + e.rate_limited, errors: existing.errors + e.errors });
          } else {
            usage.insert({ id: newId(), business_id: e.businessId, api_key_id: e.keyId, environment: e.environment, hour_start: e.hourStart, requests: e.requests, accepted: e.accepted, rejected: e.rejected, rate_limited: e.rate_limited, errors: e.errors });
          }
        }
      });
      return entries.length;
    },

    /** Hourly usage per key for the last `hours`, plus the live rate-limit window of each key. */
    /** @param {string} businessId @param {any} [options] */
    async usageReport(businessId, { hours = 24, environment } = {}) {
      await service.flushUsage();
      const since = new Date(Math.floor(clock.nowMs() / HOUR_MS) * HOUR_MS - (hours - 1) * HOUR_MS).toISOString();
      const rows = usage.find((u) => u.business_id === businessId && u.hour_start >= since && (!environment || u.environment === environment));
      const perKey = (await Promise.all(keys.find((k) => k.business_id === businessId && (!environment || k.environment === environment)).map(async (k) => {
        const mine = rows.filter((u) => u.api_key_id === k.id).sort((a, b) => a.hour_start.localeCompare(b.hour_start));
        const sum = (field) => mine.reduce((total, r) => total + r[field], 0);
        return {
          key: service.toPublic(k),
          totals: { requests: sum('requests'), accepted: sum('accepted'), rejected: sum('rejected'), rateLimited: sum('rate_limited'), errors: sum('errors') },
          hourly: mine.map((r) => ({ hourStart: r.hour_start, requests: r.requests, accepted: r.accepted, rejected: r.rejected, rateLimited: r.rate_limited, errors: r.errors })),
          rateLimit: await core.limiter.peek(`key:${k.id}`, limitFor(k)),
        };
      }))).filter((entry) => entry.totals.requests > 0 || entry.key.status === 'active');
      return { hours, since, keys: perKey };
    },

    /** Totals across keys for the health summary. */
    usageTotals(businessId, hours = 24) {
      const since = new Date(clock.nowMs() - hours * HOUR_MS).toISOString();
      const rows = usage.find((u) => u.business_id === businessId && u.hour_start >= since);
      const pending = [...buffer.values()].filter((e) => e.businessId === businessId);
      const sum = (field, bufferField = field) => rows.reduce((t, r) => t + r[field], 0) + pending.reduce((t, e) => t + e[bufferField], 0);
      return { requests: sum('requests'), accepted: sum('accepted'), rejected: sum('rejected'), rateLimited: sum('rate_limited'), errors: sum('errors') };
    },
  };
  return service;
}
