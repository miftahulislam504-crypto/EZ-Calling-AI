import { hmacSha256Hex, newId, randomToken, safeEqual, sha256Hex } from '../../common/platform.mjs';

export function deviceLabel(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : /curl|node|undici|python|postman/i.test(ua) ? 'API client' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'unknown system';
  return `${browser} on ${os}`;
}

const TOUCH_INTERVAL_MS = 60_000;

/** Server-side sessions: opaque token in an HttpOnly cookie, only its SHA-256 stored; idle and absolute expiry; device list. */
export function createSessionsService({ db, clock, config, services }) {
  const table = db.table('sessions');
  const cookieName = config.auth.cookieSecure ? '__Host-va_session' : 'va_session';
  const csrfKey = hmacSha256Hex(config.secrets.key, 'vap-csrf-v1');
  const idleMs = config.auth.sessionIdleMinutes * 60_000;
  const absoluteMs = config.auth.sessionAbsoluteHours * 3_600_000;
  const iso = (ms) => new Date(ms).toISOString();

  const isLive = (s) => !s.revoked_at && Date.parse(s.expires_at) > clock.nowMs() && Date.parse(s.idle_expires_at) > clock.nowMs();

  const service = {
    cookieName,
    maxAgeSeconds: Math.floor(absoluteMs / 1000),

    async create({ user, ip, userAgent, mfaVerified }) {
      const token = randomToken(32);
      const now = clock.nowMs();
      const first = services.members.listForUser(user.id)[0];
      const session = await db.transaction(async () => table.insert({
        id: newId(), user_id: user.id, token_hash: sha256Hex(token), active_business_id: first?.business_id ?? null, mfa_verified: Boolean(mfaVerified),
        ip: ip ?? null, user_agent: (userAgent ?? '').slice(0, 255), device_label: deviceLabel(userAgent), created_at: iso(now), last_seen_at: iso(now),
        idle_expires_at: iso(now + idleMs), expires_at: iso(now + absoluteMs), revoked_at: null, revoked_reason: null,
      }));
      return { session, token };
    },

    /** @returns {Promise<{ session: any, user: any } | null>} */
    async authenticate(token) {
      if (!token || typeof token !== 'string' || token.length > 200) return null;
      const session = table.findOne((s) => s.token_hash === sha256Hex(token));
      if (!session || !isLive(session)) return null;
      const user = services.users.get(session.user_id);
      if (!user || user.status !== 'active') return null;
      const now = clock.nowMs();
      if (now - Date.parse(session.last_seen_at) > TOUCH_INTERVAL_MS) {
        await db.transaction(async () => { table.update(session.id, { last_seen_at: iso(now), idle_expires_at: iso(Math.min(now + idleMs, Date.parse(session.expires_at))) }); });
      }
      return { session: table.get(session.id), user };
    },

    revoke: (sessionId, reason = 'signed_out') => db.transaction(async () => { const s = table.get(sessionId); if (s && !s.revoked_at) table.update(sessionId, { revoked_at: iso(clock.nowMs()), revoked_reason: reason }); return Boolean(s); }),

    revokeAllForUser: (userId, { exceptSessionId = null, reason = 'revoked' } = {}) => db.transaction(async () => {
      const live = table.find((s) => s.user_id === userId && !s.revoked_at && s.id !== exceptSessionId);
      for (const s of live) table.update(s.id, { revoked_at: iso(clock.nowMs()), revoked_reason: reason });
      return live.length;
    }),

    listForUser: (userId) => table.find((s) => s.user_id === userId && isLive(s)).sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at)),
    get: (id) => table.get(id),

    setActiveBusiness: (sessionId, businessId) => db.transaction(async () => table.update(sessionId, { active_business_id: businessId })),
    setMfaVerified: (sessionId) => db.transaction(async () => table.update(sessionId, { mfa_verified: true })),
    clearActiveBusiness: (userId, businessId) => db.transaction(async () => {
      for (const s of table.find((x) => x.user_id === userId && x.active_business_id === businessId)) table.update(s.id, { active_business_id: null });
    }),

    csrfToken: (session) => hmacSha256Hex(csrfKey, session.id),
    verifyCsrf: (session, token) => typeof token === 'string' && safeEqual(service.csrfToken(session), token),

    cookie(token) { return { name: cookieName, value: token, maxAgeSeconds: service.maxAgeSeconds, secure: config.auth.cookieSecure }; },

    /** Maintenance: drop sessions that ended (signed out, idle-expired or past their lifetime) more than a day ago. */
    purgeExpired: () => db.transaction(async () => {
      const cutoff = clock.nowMs() - 86_400_000;
      const stale = table.find((s) => (s.revoked_at && Date.parse(s.revoked_at) < cutoff) || Date.parse(s.expires_at) < cutoff || Date.parse(s.idle_expires_at) < cutoff);
      for (const s of stale) table.delete(s.id);
      return stale.length;
    }),

    toPublic: (s, currentId) => ({ id: s.id, deviceLabel: s.device_label, ip: s.ip, createdAt: s.created_at, lastSeenAt: s.last_seen_at, expiresAt: s.expires_at, mfaVerified: s.mfa_verified, current: s.id === currentId }),
  };
  return service;
}
