import { AppError, generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, isPrivilegedRole, newId, otpauthUri, randomToken, safeEqual, sha256Hex, verifyPassword, verifyTotp } from '../../common/platform.mjs';

const CHALLENGE_TTL_MS = 5 * 60_000;
const CHALLENGE_MAX_ATTEMPTS = 5;

/** Time-based one-time passwords (RFC 6238) with replay protection, hashed single-use recovery codes, and login challenges. */
export function createMfaService({ db, clock, config, secretBox, services }) {
  const mfa = db.table('user_mfa');
  const challenges = db.table('mfa_challenges');
  const iso = (ms = clock.nowMs()) => new Date(ms).toISOString();

  const service = {
    isEnabled: (userId) => Boolean(mfa.get(userId)?.enabled_at),

    async startEnrollment(user) {
      if (service.isEnabled(user.id)) throw new AppError('CONFLICT', 'Two-step verification is already enabled');
      const secret = generateTotpSecret();
      await db.transaction(async () => {
        const row = { user_id: user.id, secret_sealed: null, pending_secret_sealed: secretBox.seal(secret, `user:${user.id}:totp-pending`), enabled_at: null, last_used_step: null, recovery_hashes: [], updated_at: iso() };
        if (mfa.get(user.id)) mfa.update(user.id, row); else mfa.insert(row);
      });
      return { secret, otpauthUri: otpauthUri({ secret, account: user.email, issuer: config.auth.mfaIssuer }) };
    },

    /** Confirm enrolment with a first code. Returns recovery codes once; other sessions are revoked. */
    async confirmEnrollment(user, code, sessionId) {
      const row = mfa.get(user.id);
      if (!row?.pending_secret_sealed) throw new AppError('CONFLICT', 'Start enrolment first');
      const secret = secretBox.open(row.pending_secret_sealed, `user:${user.id}:totp-pending`);
      const step = verifyTotp(secret, code, { nowMs: clock.nowMs() });
      if (step === null) throw new AppError('INVALID_MFA_CODE');
      const codes = generateRecoveryCodes(10);
      await db.transaction(async () => {
        mfa.update(user.id, { secret_sealed: secretBox.seal(secret, `user:${user.id}:totp`), pending_secret_sealed: null, enabled_at: iso(), last_used_step: step, recovery_hashes: codes.map(hashRecoveryCode), updated_at: iso() });
        await services.auth.sessions.setMfaVerified(sessionId);
        await services.auth.sessions.revokeAllForUser(user.id, { exceptSessionId: sessionId, reason: 'mfa_enabled' });
        await services.audit.record({ actor: { userId: user.id }, action: 'auth.mfa.enabled', targetType: 'user', targetId: user.id });
      });
      return codes;
    },

    /** Check a TOTP code or consume a recovery code.
     * @param {string} userId
     * @param {{ code?: string, recoveryCode?: string }} input
     * @returns {Promise<'totp'|'recovery'|null>} */
    async verify(userId, { code, recoveryCode }) {
      const row = mfa.get(userId);
      if (!row?.enabled_at) return null;
      if (code) {
        const step = verifyTotp(secretBox.open(row.secret_sealed, `user:${userId}:totp`), code, { nowMs: clock.nowMs(), lastUsedStep: row.last_used_step });
        if (step === null) return null;
        await db.transaction(async () => { mfa.update(userId, { last_used_step: step, updated_at: iso() }); });
        return 'totp';
      }
      if (recoveryCode) {
        const hash = hashRecoveryCode(recoveryCode);
        const match = row.recovery_hashes.find((h) => safeEqual(h, hash));
        if (!match) return null;
        await db.transaction(async () => { mfa.update(userId, { recovery_hashes: row.recovery_hashes.filter((h) => h !== match), updated_at: iso() }); });
        return 'recovery';
      }
      return null;
    },

    recoveryCodesRemaining: (userId) => mfa.get(userId)?.recovery_hashes.length ?? 0,

    /** Disable two-step verification. Refused for roles that must have it. */
    async disable(user, { password, code }, memberships) {
      const privileged = user.platform_role === 'super_admin' || memberships.some((m) => isPrivilegedRole(m.role));
      if (config.auth.requireMfaForPrivileged && privileged) throw new AppError('MFA_REQUIRED_BY_POLICY');
      if (!(await verifyPassword(password, user.password_hash))) throw new AppError('INVALID_CREDENTIALS');
      if (!(await service.verify(user.id, { code }))) throw new AppError('INVALID_MFA_CODE');
      await db.transaction(async () => {
        mfa.delete(user.id);
        await services.audit.record({ actor: { userId: user.id }, action: 'auth.mfa.disabled', targetType: 'user', targetId: user.id });
      });
    },

    async regenerateRecoveryCodes(user, { password, code }) {
      if (!(await verifyPassword(password, user.password_hash))) throw new AppError('INVALID_CREDENTIALS');
      if (!(await service.verify(user.id, { code }))) throw new AppError('INVALID_MFA_CODE');
      const codes = generateRecoveryCodes(10);
      await db.transaction(async () => {
        mfa.update(user.id, { recovery_hashes: codes.map(hashRecoveryCode), updated_at: iso() });
        await services.audit.record({ actor: { userId: user.id }, action: 'auth.mfa.recovery_codes_regenerated', targetType: 'user', targetId: user.id });
      });
      return codes;
    },

    // ---- login challenges: short-lived, single-use, attempt-limited ----
    async createChallenge({ user, ip, userAgent }) {
      const token = randomToken(32);
      await db.transaction(async () => challenges.insert({ id: newId(), user_id: user.id, token_hash: sha256Hex(token), ip: ip ?? null, user_agent: (userAgent ?? '').slice(0, 255), attempts: 0, expires_at: iso(clock.nowMs() + CHALLENGE_TTL_MS), consumed_at: null, created_at: iso() }));
      return { token, expiresInSeconds: CHALLENGE_TTL_MS / 1000 };
    },

    findChallenge(token) {
      if (typeof token !== 'string' || token.length > 200) return null;
      const c = challenges.findOne((x) => x.token_hash === sha256Hex(token));
      return c && !c.consumed_at && Date.parse(c.expires_at) > clock.nowMs() && c.attempts < CHALLENGE_MAX_ATTEMPTS ? c : null;
    },
    recordChallengeFailure: (id) => db.transaction(async () => { const c = challenges.get(id); if (c) challenges.update(id, { attempts: c.attempts + 1 }); }),
    consumeChallenge: (id) => db.transaction(async () => { challenges.update(id, { consumed_at: iso() }); }),

    purgeExpiredChallenges: () => db.transaction(async () => {
      const stale = challenges.find((c) => Date.parse(c.expires_at) < clock.nowMs() - 3_600_000);
      for (const c of stale) challenges.delete(c.id);
      return stale.length;
    }),
  };
  return service;
}
