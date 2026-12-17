import { AppError, v, PASSWORD_POLICY } from '../../common/platform.mjs';

const secret = (max = 256) => v.string({ min: 1, max, trim: false });
const sessionCookie = (sessions, token) => [{ ...sessions.cookie(token) }];

export function authRoutes({ services, config }) {
  const { auth } = services;
  const respond = (status, payload, token) => ({ status, body: payload, cookies: token ? sessionCookie(auth.sessions, token) : undefined });

  return [
    {
      method: 'GET', path: '/auth/config', summary: 'Public sign-in configuration', tags: ['Authentication'], auth: 'public', allowPasswordChangePending: true,
      async handler() { return { body: { ...auth.service.registrationStatus(), passwordMinLength: PASSWORD_POLICY.minLength, saasMode: config.saas.mode, statusPage: '/status.html', developerPortal: '/developers.html' } }; },
    },
    {
      method: 'POST', path: '/auth/register', summary: 'Create an account (subject to the registration mode)', tags: ['Authentication'], auth: 'public', rateLimit: 'auth',
      body: v.object({ email: v.email(), name: v.string({ min: 1, max: 100 }), password: secret() }),
      async handler({ body, ip, userAgent }) {
        const { user, session, token } = await auth.service.register({ ...body, ip, userAgent });
        return respond(201, { status: 'authenticated', ...auth.service.sessionInfo({ user, session }) }, token);
      },
    },
    {
      method: 'POST', path: '/auth/login', summary: 'Sign in with email and password', tags: ['Authentication'], auth: 'public', rateLimit: 'auth',
      body: v.object({ email: v.email(), password: secret() }),
      async handler({ body, ip, userAgent }) {
        const result = await auth.service.login({ ...body, ip, userAgent });
        if (result.status === 'mfa_required') return { body: { status: 'mfa_required', challengeToken: result.challengeToken, expiresInSeconds: result.expiresInSeconds } };
        return respond(200, { status: 'authenticated', ...auth.service.sessionInfo(result) }, result.token);
      },
    },
    {
      method: 'POST', path: '/auth/mfa/verify', summary: 'Complete sign-in with a verification or recovery code', tags: ['Authentication'], auth: 'public', rateLimit: 'auth',
      body: v.object({ challengeToken: v.string({ min: 10, max: 200 }), code: v.optional(v.string({ min: 6, max: 6, pattern: /^\d{6}$/, patternMessage: 'must be 6 digits' })), recoveryCode: v.optional(v.string({ min: 8, max: 20 })) }),
      async handler({ body, ip, userAgent }) {
        if (Boolean(body.code) === Boolean(body.recoveryCode)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'code', message: 'provide either code or recoveryCode' }] });
        const result = await auth.service.verifyMfaChallenge({ ...body, ip, userAgent });
        return respond(200, { status: 'authenticated', ...auth.service.sessionInfo(result) }, result.token);
      },
    },
    {
      method: 'POST', path: '/auth/logout', summary: 'Sign out of the current session', tags: ['Authentication'], allowPasswordChangePending: true,
      async handler({ auth: a }) {
        await auth.service.logout(a.session);
        return { body: { signedOut: true }, cookies: [{ name: auth.sessions.cookieName, value: '', maxAgeSeconds: 0, secure: auth.sessions.cookie('x').secure }] };
      },
    },
    {
      method: 'GET', path: '/session', summary: 'Current session, memberships, permissions and CSRF token', tags: ['Authentication'], allowPasswordChangePending: true,
      async handler({ auth: a }) { return { body: auth.service.sessionInfo(a) }; },
    },
    {
      method: 'POST', path: '/session/switch-business', summary: 'Switch the active workspace', tags: ['Authentication'],
      body: v.object({ businessId: v.uuid() }),
      async handler({ auth: a, body }) {
        if (!services.members.getActive(a.user.id, body.businessId)) throw new AppError('NOT_FOUND', 'Workspace not found');
        const session = await auth.sessions.setActiveBusiness(a.session.id, body.businessId);
        return { body: auth.service.sessionInfo({ user: a.user, session }) };
      },
    },
    {
      method: 'GET', path: '/auth/sessions', summary: 'List signed-in devices', tags: ['Authentication'],
      async handler({ auth: a }) { return { body: { items: auth.sessions.listForUser(a.user.id).map((s) => auth.sessions.toPublic(s, a.session.id)) } }; },
    },
    {
      method: 'DELETE', path: '/auth/sessions/:sessionId', summary: 'Sign out another device', tags: ['Authentication'],
      async handler({ auth: a, params }) {
        const target = auth.sessions.get(params.sessionId);
        if (!target || target.user_id !== a.user.id) throw new AppError('NOT_FOUND', 'Session not found');
        await auth.sessions.revoke(target.id, 'revoked_by_user');
        await services.audit.record({ actor: { userId: a.user.id }, action: 'auth.session.revoked', targetType: 'session', targetId: target.id });
        return { body: { revoked: true } };
      },
    },
    {
      method: 'POST', path: '/auth/sessions/revoke-others', summary: 'Sign out every other device', tags: ['Authentication'],
      async handler({ auth: a }) {
        const count = await auth.sessions.revokeAllForUser(a.user.id, { exceptSessionId: a.session.id, reason: 'revoked_by_user' });
        await services.audit.record({ actor: { userId: a.user.id }, action: 'auth.session.revoked_others', metadata: { count } });
        return { body: { revoked: count } };
      },
    },
    {
      method: 'POST', path: '/auth/password/change', summary: 'Change password and sign out other devices', tags: ['Authentication'], allowPasswordChangePending: true, rateLimit: 'auth',
      body: v.object({ currentPassword: secret(), newPassword: secret() }),
      async handler({ auth: a, body }) {
        await auth.service.changePassword({ user: a.user, session: a.session, ...body });
        return { body: { changed: true } };
      },
    },
    {
      method: 'POST', path: '/auth/mfa/enroll/start', summary: 'Begin two-step verification setup', tags: ['Two-step verification'],
      async handler({ auth: a }) { return { body: await auth.mfa.startEnrollment(a.user) }; },
    },
    {
      method: 'POST', path: '/auth/mfa/enroll/confirm', summary: 'Confirm setup with a code; returns recovery codes once', tags: ['Two-step verification'], rateLimit: 'auth',
      body: v.object({ code: v.string({ min: 6, max: 6, pattern: /^\d{6}$/, patternMessage: 'must be 6 digits' }) }),
      async handler({ auth: a, body }) { return { body: { recoveryCodes: await auth.mfa.confirmEnrollment(a.user, body.code, a.session.id) } }; },
    },
    {
      method: 'POST', path: '/auth/mfa/disable', summary: 'Turn off two-step verification (not allowed for privileged roles)', tags: ['Two-step verification'], rateLimit: 'auth',
      body: v.object({ password: secret(), code: v.string({ min: 6, max: 6, pattern: /^\d{6}$/, patternMessage: 'must be 6 digits' }) }),
      async handler({ auth: a, body }) {
        await auth.mfa.disable(a.user, body, services.members.listForUser(a.user.id));
        return { body: { disabled: true } };
      },
    },
    {
      method: 'POST', path: '/auth/mfa/recovery-codes', summary: 'Replace recovery codes', tags: ['Two-step verification'], rateLimit: 'auth',
      body: v.object({ password: secret(), code: v.string({ min: 6, max: 6, pattern: /^\d{6}$/, patternMessage: 'must be 6 digits' }) }),
      async handler({ auth: a, body }) { return { body: { recoveryCodes: await auth.mfa.regenerateRecoveryCodes(a.user, body) } }; },
    },
  ];
}
