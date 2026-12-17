import { randomBytes } from 'node:crypto';
import { ACCOUNT_TOKEN, AppError, newId, sha256Hex } from '../../common/platform.mjs';

const RESEND_GAP_MS = 60_000;
const MAX_RESETS_PER_HOUR = 3;

/**
 * Email verification and password reset. Tokens are random, stored only as a hash, valid once and for a short time. Asking for a password reset
 * never reveals whether an address has an account. A successful reset signs the person out everywhere.
 */
export function createAccountRecoveryService(core) {
  const { db, clock, config, services } = core;
  const table = db.table('account_tokens');
  const now = () => clock.now().toISOString();
  const link = (path, token) => `${config.publicUrl.replace(/\/$/, '')}/#/${path}/${token}`;

  const issue = (userId, purpose, ttlMs) => {
    const token = `${purpose === 'verify_email' ? 'ver' : 'rst'}_${randomBytes(24).toString('base64url')}`;
    for (const old of table.find((t) => t.user_id === userId && t.purpose === purpose && !t.consumed_at)) table.update(old.id, { consumed_at: now() });
    table.insert({ id: newId(), user_id: userId, purpose, token_hash: sha256Hex(token), expires_at: new Date(clock.nowMs() + ttlMs).toISOString(), consumed_at: null, created_at: now() });
    return token;
  };
  const consume = (token, purpose) => {
    const row = table.findOne((t) => t.token_hash === sha256Hex(String(token)) && t.purpose === purpose);
    if (!row || row.consumed_at || row.expires_at <= now()) throw new AppError('TOKEN_INVALID');
    table.update(row.id, { consumed_at: now() });
    return row;
  };

  const service = {
    async sendVerification(user) {
      const token = await db.transaction(async () => issue(user.id, 'verify_email', ACCOUNT_TOKEN.verifyTtlHours * 3_600_000));
      await services.mail.send({ to: user.email, kind: 'verify_email', subject: 'Confirm your email address', body: `Hello ${user.name},\n\nConfirm your email address to finish setting up your account:\n${link('verify-email', token)}\n\nThe link works once and expires in ${ACCOUNT_TOKEN.verifyTtlHours} hours.` });
    },
    async resendVerification(user) {
      if (user.email_verified_at) throw new AppError('CONFLICT', 'Your email address is already confirmed');
      const last = table.find((t) => t.user_id === user.id && t.purpose === 'verify_email').sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (last && clock.nowMs() - Date.parse(last.created_at) < RESEND_GAP_MS) throw new AppError('RATE_LIMITED', 'A confirmation email was sent a moment ago. Check your inbox or wait a minute');
      await service.sendVerification(user);
      return { sent: true };
    },
    async verifyEmail(token) {
      return db.transaction(async () => {
        const row = consume(token, 'verify_email');
        const user = services.users.get(row.user_id);
        if (!user || user.status !== 'active') throw new AppError('TOKEN_INVALID');
        if (!user.email_verified_at) services.users.update(user.id, { email_verified_at: now() });
        await services.audit.record({ actor: { userId: user.id }, action: 'auth.email_verified', targetType: 'user', targetId: user.id });
        return { verified: true };
      });
    },
    /** Always answers the same way. A reset email is sent only when the address has an active account and has not asked too often. */
    async forgotPassword(email) {
      const user = services.users.findByEmail(email);
      if (!user || user.status !== 'active') return { accepted: true };
      const recent = table.count((t) => t.user_id === user.id && t.purpose === 'reset_password' && Date.parse(t.created_at) > clock.nowMs() - 3_600_000);
      if (recent >= MAX_RESETS_PER_HOUR) return { accepted: true };
      const token = await db.transaction(async () => { const t = issue(user.id, 'reset_password', ACCOUNT_TOKEN.resetTtlMinutes * 60_000); await services.audit.record({ actor: { userId: user.id }, action: 'auth.password_reset_requested', targetType: 'user', targetId: user.id }); return t; });
      await services.mail.send({ to: user.email, kind: 'reset_password', subject: 'Reset your password', body: `Hello ${user.name},\n\nSomeone asked to reset the password for this account. If it was you, open this link within ${ACCOUNT_TOKEN.resetTtlMinutes} minutes:\n${link('reset-password', token)}\n\nIf it was not you, ignore this email. Your password has not changed.` });
      return { accepted: true };
    },
    async resetPassword({ token, password }) {
      return db.transaction(async () => {
        const row = consume(token, 'reset_password');
        const user = services.users.get(row.user_id);
        if (!user || user.status !== 'active') throw new AppError('TOKEN_INVALID');
        services.users.assertPasswordAcceptable(password, { email: user.email, name: user.name });
        services.users.update(user.id, { password_hash: await services.users.hash(password), password_changed_at: now(), must_change_password: false });
        await services.auth.sessions.revokeAllForUser(user.id, { reason: 'password_reset' });
        await services.audit.record({ actor: { userId: user.id }, action: 'auth.password_reset', targetType: 'user', targetId: user.id });
        return { reset: true };
      });
    },
    async purgeExpired() { return db.transaction(async () => { let n = 0; const cutoff = new Date(clock.nowMs() - 7 * 86_400_000).toISOString(); for (const t of table.find((x) => x.expires_at < cutoff)) { table.delete(t.id); n += 1; } return n; }); },
  };
  return service;
}
