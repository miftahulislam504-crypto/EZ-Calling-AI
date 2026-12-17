import { h, banner, button, busy, field, toast, mount } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { PRODUCT_NAME } from '../lib/brand.js';
import { navigate } from '../lib/router.js';
import { authLayout, errorBox } from './auth.js';
import { ROLE_LABELS } from '/shared/contracts/index.mjs';

const backToLogin = () => h('p', { class: 'auth-foot' }, h('a', { href: '#/login' }, 'Back to sign in'));

export function forgotPasswordView(ctx) {
  document.title = `Reset your password - ${PRODUCT_NAME}`;
  const email = field({ label: 'Email', name: 'email', type: 'email', autocomplete: 'username', placeholder: 'you@company.com' });
  const out = h('div', { 'aria-live': 'polite' });
  const submit = button({ label: 'Send reset link', kind: 'primary', type: 'submit' }); submit.classList.add('btn-block');
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault();
    await busy(submit, async () => {
      try { await api.post('/auth/password/forgot', { email: email.input.value }); mount(out, banner('ok', 'If that address has an account, a reset link is on its way. It works once and expires in one hour.')); }
      catch (err) { mount(out, banner('bad', err.message)); }
    });
  } }, email.el, out, submit);
  return authLayout(h('h2', null, 'Reset your password'), h('p', { class: 'muted' }, 'Enter your email and we will send you a link to choose a new password.'), form, backToLogin());
}

export function resetPasswordView(ctx, token) {
  document.title = `Choose a new password - ${PRODUCT_NAME}`;
  const password = field({ label: 'New password', name: 'password', type: 'password', autocomplete: 'new-password', hint: `At least ${ctx.state.config?.passwordMinLength ?? 12} characters, not easy to guess.` });
  const err = errorBox();
  const submit = button({ label: 'Set new password', kind: 'primary', type: 'submit' }); submit.classList.add('btn-block');
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); err.show('');
    await busy(submit, async () => {
      try { await api.post('/auth/password/reset', { token, password: password.input.value }); toast({ title: 'Password changed', body: 'Sign in with your new password.' }); navigate('/login'); }
      catch (error) { err.show(error instanceof ApiError && error.code === 'TOKEN_INVALID' ? 'This link has expired or was already used. Ask for a new one.' : (error.fieldErrors?.().password ?? error.message)); }
    });
  } }, password.el, err.el, submit);
  return authLayout(h('h2', null, 'Choose a new password'), h('p', { class: 'muted' }, 'You will be signed out everywhere and asked to sign in again.'), form, h('p', { class: 'auth-foot' }, h('a', { href: '#/forgot-password' }, 'Ask for a new link'), ' or ', h('a', { href: '#/login' }, 'back to sign in')));
}

export function verifyEmailView(ctx, token) {
  document.title = `Confirm your email - ${PRODUCT_NAME}`;
  const out = h('div', { 'aria-live': 'polite' }, banner('info', 'Confirming your email address...'));
  api.post('/auth/email/verify', { token }).then(async () => { mount(out, banner('ok', 'Your email address is confirmed.')); if (ctx.state.session) await ctx.refreshSession().catch(() => {}); }).catch((e) => mount(out, banner('bad', e.code === 'TOKEN_INVALID' ? 'This link has expired or was already used. Sign in and ask for a new confirmation email from your profile.' : e.message)));
  return authLayout(h('h2', null, 'Email confirmation'), out, h('p', { class: 'auth-foot' }, h('a', { href: ctx.state.session ? '#/' : '#/login' }, ctx.state.session ? 'Go to the dashboard' : 'Go to sign in')));
}

/** The page an invitation link opens. Works signed out (create an account or sign in) and signed in (accept). */
export function inviteView(ctx, token) {
  document.title = `Join a workspace - ${PRODUCT_NAME}`;
  const body = h('div', { class: 'stack' }, banner('info', 'Checking your invitation...'));
  const card = authLayout(h('h2', null, 'You are invited'), body);
  (async () => {
    let p;
    try { p = await api.post('/invitations/preview', { token }); } catch { try { sessionStorage.removeItem('va-invite'); } catch { /* ignore */ } mount(body, h('div', { class: 'stack' }, banner('bad', 'This invitation is no longer valid. It may have expired, been revoked or already been used. Ask the person who invited you to send a new one.'), backToLogin())); return; }
    const intro = h('p', null, 'Join ', h('strong', null, p.workspaceName), ' as ', h('strong', null, ROLE_LABELS[p.role] ?? p.role), '. The invitation is for ', h('strong', null, p.email), '.');
    const s = ctx.state.session;
    if (s) {
      if (s.user.email.toLowerCase() !== p.email.toLowerCase()) { mount(body, h('div', { class: 'stack' }, intro, banner('warn', `You are signed in as ${s.user.email}. This invitation is for ${p.email}. Sign out and use that address.`), button({ label: 'Sign out', onClick: () => ctx.signOut() }))); return; }
      const accept = button({ label: 'Accept invitation', kind: 'primary', onClick: async () => { await busy(accept, async () => { try { await api.post('/invitations/accept', { token }); try { sessionStorage.removeItem('va-invite'); } catch { /* ignore */ } await ctx.refreshSession(); toast({ title: 'You joined the workspace' }); navigate('/'); ctx.rerender(); } catch (e) { mount(body, h('div', { class: 'stack' }, intro, banner('bad', e.message))); } }); } });
      mount(body, h('div', { class: 'stack' }, intro, accept)); return;
    }
    if (p.accountExists) {
      mount(body, h('div', { class: 'stack' }, intro, banner('info', 'You already have an account with this address. Sign in to accept.'), button({ label: 'Sign in to accept', kind: 'primary', onClick: () => { try { sessionStorage.setItem('va-invite', token); } catch { /* ignore */ } navigate('/login'); } }))); return;
    }
    const name = field({ label: 'Your name', name: 'name', autocomplete: 'name' });
    const password = field({ label: 'Choose a password', name: 'password', type: 'password', autocomplete: 'new-password', hint: `At least ${ctx.state.config?.passwordMinLength ?? 12} characters.` });
    const err = errorBox();
    const submit = button({ label: 'Create account and join', kind: 'primary', type: 'submit' }); submit.classList.add('btn-block');
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault(); err.show('');
      await busy(submit, async () => {
        try {
          await api.post('/invitations/accept-new', { token, name: name.input.value, password: password.input.value });
          const r = await api.post('/auth/login', { email: p.email, password: password.input.value });
          if (r?.status === 'mfa_required') { navigate('/login'); return; }
          ctx.setSession(r); await ctx.refreshSession(); toast({ title: 'Welcome', body: `You joined ${p.workspaceName}.` }); navigate('/'); ctx.rerender();
        } catch (error) { const fe = error instanceof ApiError ? error.fieldErrors() : {}; err.show(fe.password ?? fe.name ?? error.message); }
      });
    } }, name.el, password.el, err.el, submit);
    mount(body, h('div', { class: 'stack' }, intro, form, h('p', { class: 'auth-foot' }, 'Already have an account with another address? ', h('a', { href: '#/login' }, 'Sign in'))));
  })();
  return card;
}
