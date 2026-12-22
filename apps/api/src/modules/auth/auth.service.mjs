import { AppError, createDummyHash, needsRehash, sha256Hex, verifyPassword } from '../../common/platform.mjs';
import { createLockoutStore } from './auth.lockouts.mjs';
import { normalizeEmail } from '../../common/email.mjs';

export function createAuthService({ db, clock, config, services, metrics }) {
  const events = metrics.counter('auth_events_total', 'Authentication events', ['event', 'outcome']);
  const lockoutMs = config.auth.loginLockoutMinutes * 60_000;
  const failures = createLockoutStore({ db, clock, secret: config.secrets.key, maxFailures: config.auth.loginMaxFailures, lockoutMs });
  const ipMax = config.auth.loginMaxFailures * 4;
  let dummy = null;
  const dummyHash = () => (dummy ??= createDummyHash({ N: config.auth.scryptN }));

  const lockKeys = (email, ip) => [`acct:${sha256Hex(normalizeEmail(email))}`, `ip:${ip}`];
  const lockedFor = async (email, ip) => Math.max(...(await Promise.all(lockKeys(email, ip).map((k) => failures.lockedForSeconds(k)))));

  const service = {
    failures,

    registrationStatus() {
      const mode = config.auth.registrationMode;
      const first = services.users.count() === 0;
      const open = mode === 'open' || (mode === 'bootstrap' && first);
      return { registration: open ? (first ? 'bootstrap' : 'open') : 'closed', passwordMinLength: 12 };
    },

    /** Build the payload the dashboard needs after any authentication step. */
    sessionInfo({ user, session }) {
      const memberships = services.members.listForUser(user.id).map((m) => {
        const b = services.businesses.get(m.business_id);
        return { businessId: b.id, businessName: b.name, slug: b.slug, role: m.role, businessStatus: b.status, timezone: b.timezone, locale: b.locale };
      });
      const active = memberships.find((m) => m.businessId === session.active_business_id) ?? memberships[0] ?? null;
      return {
        user: { ...services.users.toPublic(user), mfaEnabled: services.auth.mfa.isEnabled(user.id) },
        session: { id: session.id, createdAt: session.created_at, expiresAt: session.expires_at, idleExpiresAt: session.idle_expires_at, mfaVerified: session.mfa_verified },
        csrfToken: services.auth.sessions.csrfToken(session),
        memberships,
        activeBusinessId: active?.businessId ?? null,
        permissions: services.permissions.permissionsFor(user, active?.role ?? null),
        mfa: { enabled: services.auth.mfa.isEnabled(user.id), enrollmentRequired: services.permissions.mfaEnrollmentRequired(user, services.members.listForUser(user.id)), recoveryCodesRemaining: services.auth.mfa.recoveryCodesRemaining(user.id) },
      };
    },

    async register({ email, name, password, ip, userAgent }) {
      const mode = config.auth.registrationMode;
      const first = services.users.count() === 0;
      if (mode === 'closed' || (mode === 'bootstrap' && !first)) throw new AppError('REGISTRATION_CLOSED');
      const user = await db.transaction(async () => {
        const created = await services.users.create({ email, name, password, platformRole: first ? 'super_admin' : null });
        await services.audit.record({ actor: { userId: created.id }, action: 'auth.registered', targetType: 'user', targetId: created.id, metadata: { firstUser: first } });
        return created;
      });
      events.inc({ event: 'register', outcome: 'success' });
      if (config.saas.mode === 'saas') await services.accountRecovery.sendVerification(user); // Phase 7: confirm the address on a SaaS deployment
      const { session, token } = await services.auth.sessions.create({ user, ip, userAgent, mfaVerified: false });
      return { user, session, token };
    },

    /** @returns {Promise<any>} authenticated session details, or an MFA challenge */
    async login({ email, password, ip, userAgent }) {
      const locked = await lockedFor(email, ip);
      if (locked) {
        events.inc({ event: 'login', outcome: 'locked' });
        await services.audit.record({ action: 'auth.login.locked', outcome: 'denied', metadata: { emailHash: sha256Hex(normalizeEmail(email)).slice(0, 12), retryAfterSeconds: locked } });
        throw new AppError('LOGIN_LOCKED', undefined, { headers: { 'retry-after': String(locked) }, details: { retryAfterSeconds: locked } });
      }
      const user = services.users.findByEmail(email);
      // Always run a full hash comparison so response time does not reveal whether the account exists.
      const passwordOk = await verifyPassword(password, user?.password_hash ?? (await dummyHash()));
      if (!user || !passwordOk || user.status !== 'active') {
        const [emailKey, ipKey] = lockKeys(email, ip);
        const nowLocked = await failures.recordFailure(emailKey);
        await failures.recordFailure(ipKey, ipMax);
        events.inc({ event: 'login', outcome: 'failure' });
        await services.audit.record({
          actor: { userId: user?.id ?? null }, action: 'auth.login.failed', outcome: 'failure',
          metadata: { reason: !user ? 'unknown_account' : !passwordOk ? 'wrong_password' : 'account_disabled', emailHash: sha256Hex(normalizeEmail(email)).slice(0, 12), lockedOut: nowLocked },
        });
        throw new AppError('INVALID_CREDENTIALS');
      }
      await failures.reset(lockKeys(email, ip)[0]);
      if (needsRehash(user.password_hash, { N: config.auth.scryptN })) {
        const upgraded = await services.users.hash(password);
        await db.transaction(async () => { services.users.update(user.id, { password_hash: upgraded }); });
      }
      if (services.auth.mfa.isEnabled(user.id)) {
        const challenge = await services.auth.mfa.createChallenge({ user, ip, userAgent });
        events.inc({ event: 'login', outcome: 'mfa_required' });
        return { status: 'mfa_required', challengeToken: challenge.token, expiresInSeconds: challenge.expiresInSeconds };
      }
      return service.completeLogin({ user, ip, userAgent, mfaVerified: false, method: 'password' });
    },

    async completeLogin({ user, ip, userAgent, mfaVerified, method }) {
      const { session, token } = await services.auth.sessions.create({ user, ip, userAgent, mfaVerified });
      await db.transaction(async () => {
        services.users.update(user.id, { last_login_at: clock.now().toISOString() });
        await services.audit.record({ actor: { userId: user.id }, action: 'auth.login.succeeded', targetType: 'session', targetId: session.id, metadata: { method, device: session.device_label } });
      });
      events.inc({ event: 'login', outcome: 'success' });
      return { status: 'authenticated', user: services.users.get(user.id), session, token };
    },

    async verifyMfaChallenge({ challengeToken, code, recoveryCode, ip, userAgent }) {
      const challenge = services.auth.mfa.findChallenge(challengeToken);
      if (!challenge) throw new AppError('INVALID_MFA_CODE', 'The sign-in attempt expired. Sign in again');
      const throttleKey = `mfa:${challenge.user_id}`;
      const locked = await failures.lockedForSeconds(throttleKey);
      if (locked) throw new AppError('LOGIN_LOCKED', undefined, { headers: { 'retry-after': String(locked) }, details: { retryAfterSeconds: locked } });
      const user = services.users.get(challenge.user_id);
      const method = user && user.status === 'active' ? await services.auth.mfa.verify(user.id, { code, recoveryCode }) : null;
      if (!method) {
        await failures.recordFailure(throttleKey);
        await services.auth.mfa.recordChallengeFailure(challenge.id);
        events.inc({ event: 'mfa', outcome: 'failure' });
        await services.audit.record({ actor: { userId: challenge.user_id }, action: 'auth.mfa.failed', outcome: 'failure', metadata: { method: code ? 'totp' : 'recovery' } });
        throw new AppError('INVALID_MFA_CODE');
      }
      await failures.reset(throttleKey);
      await services.auth.mfa.consumeChallenge(challenge.id);
      events.inc({ event: 'mfa', outcome: 'success' });
      if (method === 'recovery') await services.audit.record({ actor: { userId: user.id }, action: 'auth.mfa.recovery_code_used', targetType: 'user', targetId: user.id });
      return service.completeLogin({ user, ip, userAgent, mfaVerified: true, method: method === 'totp' ? 'password+totp' : 'password+recovery' });
    },

    async logout(session) {
      await services.auth.sessions.revoke(session.id, 'signed_out');
      await services.audit.record({ actor: { userId: session.user_id }, action: 'auth.logout', targetType: 'session', targetId: session.id });
    },

    async changePassword({ user, session, currentPassword, newPassword }) {
      if (!(await verifyPassword(currentPassword, user.password_hash))) {
        await services.audit.record({ actor: { userId: user.id }, action: 'auth.password.change_failed', outcome: 'failure' });
        throw new AppError('INVALID_CREDENTIALS', 'The current password is incorrect');
      }
      services.users.assertPasswordAcceptable(newPassword, { email: user.email, name: user.name });
      if (await verifyPassword(newPassword, user.password_hash)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'newPassword', message: 'must be different from the current password' }] });
      const hash = await services.users.hash(newPassword);
      await db.transaction(async () => {
        services.users.update(user.id, { password_hash: hash, must_change_password: false, password_changed_at: clock.now().toISOString() });
        const revoked = await services.auth.sessions.revokeAllForUser(user.id, { exceptSessionId: session.id, reason: 'password_changed' });
        await services.audit.record({ actor: { userId: user.id }, action: 'auth.password.changed', targetType: 'user', targetId: user.id, metadata: { otherSessionsRevoked: revoked } });
      });
    },
  };
  return service;
}
