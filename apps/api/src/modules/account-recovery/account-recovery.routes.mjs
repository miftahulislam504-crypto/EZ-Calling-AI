import { v } from '../../common/platform.mjs';

export function accountRecoveryRoutes({ services }) {
  const token = v.string({ min: 20, max: 80 });
  return [
    { method: 'POST', path: '/auth/email/verify', summary: 'Confirm an email address with the link from the confirmation email', tags: ['Authentication'], auth: 'public', rateLimit: 'auth',
      body: v.object({ token }), async handler({ body }) { return { body: await services.accountRecovery.verifyEmail(body.token) }; } },
    { method: 'POST', path: '/auth/email/resend', summary: 'Send the confirmation email again', tags: ['Authentication'], rateLimit: 'auth', allowPasswordChangePending: true,
      async handler({ auth }) { return { body: await services.accountRecovery.resendVerification(auth.user) }; } },
    { method: 'POST', path: '/auth/password/forgot', summary: 'Ask for a password reset email. The answer is the same whether or not the address has an account', tags: ['Authentication'], auth: 'public', rateLimit: 'auth',
      body: v.object({ email: v.email() }), async handler({ body }) { return { status: 202, body: await services.accountRecovery.forgotPassword(body.email) }; } },
    { method: 'POST', path: '/auth/password/reset', summary: 'Set a new password with the link from the reset email; every session is signed out', tags: ['Authentication'], auth: 'public', rateLimit: 'auth',
      body: v.object({ token, password: v.string({ min: 1, max: 200 }) }), async handler({ body }) { return { body: await services.accountRecovery.resetPassword(body) }; } },
  ];
}
