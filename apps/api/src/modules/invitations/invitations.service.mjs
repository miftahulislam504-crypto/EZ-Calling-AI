import { randomBytes } from 'node:crypto';
import { AppError, INVITATION, canManageRole, newId, sha256Hex } from '../../common/platform.mjs';
import { normalizeEmail } from '../../common/email.mjs';
import { addDaysIso } from '../../common/dates.mjs';

/**
 * Team invitations (plan section 4.1). An invitation is a one-time link sent by email to a person who may or may not have an account yet.
 * Only a hash of the token is stored. The link works once, for a limited time, and only for the address it was sent to. An invitation counts as a seat
 * from the moment it is sent, so a workspace cannot invite past its plan. Accepting an invitation is the one way to get an account on a deployment
 * whose registration is closed: the invitation itself is the authorisation.
 */
export function createInvitationsService(core) {
  const { db, clock, config, services } = core;
  const table = db.table('invitations');
  const now = () => clock.now().toISOString();
  const hashOf = (token) => sha256Hex(token);
  const newToken = () => `inv_${randomBytes(24).toString('base64url')}`;
  const effectiveStatus = (i) => (i.status === 'pending' && i.expires_at <= now() ? 'expired' : i.status);
  const link = (token) => `${config.publicUrl.replace(/\/$/, '')}/#/invite/${token}`;
  const workspaceName = async (businessId) => (await services.onboarding.getBranding(businessId)).effectiveName;
  const publicInvitation = (i) => ({ id: i.id, email: i.email, role: i.role, status: effectiveStatus(i), expiresAt: i.expires_at, lastSentAt: i.last_sent_at, sendCount: i.send_count, invitedBy: services.users.get(i.invited_by)?.name ?? null, createdAt: i.created_at, acceptedAt: i.accepted_at });
  const invalid = () => new AppError('INVITATION_INVALID');

  async function deliver(invitation, token, inviter) {
    const name = await workspaceName(invitation.business_id);
    await services.mail.send({ to: invitation.email, kind: 'invitation', businessId: invitation.business_id, subject: `${inviter.name} invited you to ${name}`, body: `${inviter.name} invited you to join ${name} as ${invitation.role.replace('_', ' ')}.\n\nOpen this link to accept. It works once and expires on ${invitation.expires_at.slice(0, 10)}:\n${link(token)}\n\nIf you were not expecting this, ignore this email.` });
  }

  const service = {
    publicInvitation,
    list: (businessId) => table.find((i) => i.business_id === businessId && i.status !== 'revoked').sort((a, b) => b.created_at.localeCompare(a.created_at)).map(publicInvitation),

    async create({ businessId, email, role, actorUser, actorRole }) {
      if (!canManageRole(actorRole, role)) throw new AppError('FORBIDDEN', 'You cannot assign this role');
      const normalized = normalizeEmail(email);
      const token = newToken();
      const row = await db.transaction(async () => {
        const user = services.users.findByEmail(email);
        if (user && services.members.getActive(user.id, businessId)) throw new AppError('CONFLICT', 'This person is already a member of the workspace');
        const pending = table.find((i) => i.business_id === businessId && i.status === 'pending' && i.expires_at > now());
        if (pending.some((i) => i.email_normalized === normalized)) throw new AppError('CONFLICT', 'An invitation is already waiting for this address. Resend it instead');
        if (pending.length >= INVITATION.maxPending) throw new AppError('CONFLICT', `A workspace can have at most ${INVITATION.maxPending} pending invitations`);
        services.billing.assertLimit(businessId, 'seats', 1);
        const stamp = now();
        const r = table.insert({ id: newId(), business_id: businessId, email: email.trim(), email_normalized: normalized, role, token_hash: hashOf(token), status: 'pending', invited_by: actorUser.id, expires_at: addDaysIso(stamp, INVITATION.ttlDays), accepted_by: null, accepted_at: null, last_sent_at: stamp, send_count: 1, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'invitation.created', targetType: 'invitation', targetId: r.id, metadata: { email: r.email, role } });
        return r;
      });
      await deliver(row, token, actorUser);
      return { invitation: publicInvitation(row), inviteUrl: link(token) };
    },

    async resend({ businessId, id, actorUser }) {
      const token = newToken();
      const row = await db.transaction(async () => {
        const i = table.get(id);
        if (!i || i.business_id !== businessId) throw new AppError('NOT_FOUND', 'Invitation not found');
        if (i.status !== 'pending') throw new AppError('CONFLICT', `This invitation is ${effectiveStatus(i)}`);
        if (i.send_count > INVITATION.maxResends) throw new AppError('RATE_LIMITED', 'This invitation was resent too many times');
        const stamp = now();
        const r = table.update(id, { token_hash: hashOf(token), expires_at: addDaysIso(stamp, INVITATION.ttlDays), last_sent_at: stamp, send_count: i.send_count + 1, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'invitation.resent', targetType: 'invitation', targetId: id });
        return r;
      });
      await deliver(row, token, actorUser);
      return { invitation: publicInvitation(row), inviteUrl: link(token) };
    },

    async revoke({ businessId, id, actorUser }) {
      return db.transaction(async () => {
        const i = table.get(id);
        if (!i || i.business_id !== businessId) throw new AppError('NOT_FOUND', 'Invitation not found');
        if (i.status !== 'pending') throw new AppError('CONFLICT', `This invitation is ${effectiveStatus(i)}`);
        const r = table.update(id, { status: 'revoked', updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'invitation.revoked', targetType: 'invitation', targetId: id, metadata: { email: i.email } });
        return publicInvitation(r);
      });
    },

    /** Public: what the link is for. Every kind of bad link gets the same answer. */
    async preview(token) {
      const i = table.findOne((x) => x.token_hash === hashOf(String(token)));
      if (!i || effectiveStatus(i) !== 'pending') throw invalid();
      const business = services.businesses.get(i.business_id);
      if (!business || business.status !== 'active') throw invalid();
      return { workspaceName: await workspaceName(i.business_id), role: i.role, email: i.email, invitedBy: services.users.get(i.invited_by)?.name ?? null, expiresAt: i.expires_at, accountExists: Boolean(services.users.findByEmail(i.email)) };
    },

    /** A signed-in person accepts. The signed-in address must be the one invited. */
    async accept({ token, user }) {
      return db.transaction(async () => {
        const i = table.findOne((x) => x.token_hash === hashOf(String(token)));
        if (!i || effectiveStatus(i) !== 'pending') throw invalid();
        if (normalizeEmail(user.email) !== i.email_normalized) throw new AppError('FORBIDDEN', 'This invitation was sent to a different email address. Sign in with that address to accept it');
        return service._finish(i, user);
      });
    },

    /** No account yet: create one from the invitation. The address is proven by the link, so it is marked verified. */
    async acceptNew({ token, name, password }) {
      return db.transaction(async () => {
        const i = table.findOne((x) => x.token_hash === hashOf(String(token)));
        if (!i || effectiveStatus(i) !== 'pending') throw invalid();
        if (services.users.findByEmail(i.email)) throw new AppError('CONFLICT', 'An account already exists for this address. Sign in to accept the invitation');
        const created = await services.users.create({ email: i.email, name, password });
        const user = services.users.update(created.id, { email_verified_at: now() });
        await services.audit.record({ actor: { userId: user.id }, action: 'auth.registered', targetType: 'user', targetId: user.id, metadata: { via: 'invitation' } });
        await service._finish(i, user);
        return { created: true, email: user.email };
      });
    },

    async _finish(i, user) {
      const business = services.businesses.get(i.business_id);
      if (!business || business.status !== 'active') throw invalid();
      if (services.members.getActive(user.id, i.business_id)) { table.update(i.id, { status: 'accepted', accepted_by: user.id, accepted_at: now(), updated_at: now() }); return { businessId: i.business_id, alreadyMember: true }; }
      services.members.createMembership({ businessId: i.business_id, userId: user.id, role: i.role, invitedBy: i.invited_by });
      table.update(i.id, { status: 'accepted', accepted_by: user.id, accepted_at: now(), updated_at: now() });
      await services.audit.record({ businessId: i.business_id, actor: { userId: user.id }, action: 'invitation.accepted', targetType: 'invitation', targetId: i.id, metadata: { role: i.role } });
      return { businessId: i.business_id, businessName: business.name, role: i.role, alreadyMember: false };
    },
  };
  return service;
}
