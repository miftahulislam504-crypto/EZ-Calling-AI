import { h, icon, button, busy, field, banner, applyFieldErrors, mount } from '../lib/ui.js';
import { logoMark } from '../lib/icons.js';
import { api, ApiError } from '../lib/api.js';
import { PRODUCT_NAME } from '../lib/brand.js';
import { navigate } from '../lib/router.js';

function brandPanel() {
  return h('aside', { class: 'auth-brand', 'aria-hidden': 'false' },
    h('div', { class: 'row' }, h('span', { class: 'logo' }, logoMark(22)), h('strong', null, PRODUCT_NAME)),
    h('div', null,
      h('h1', null, 'Every customer call, automated and under control.'),
      h('p', { class: 'lead' }, 'Confirm orders, route to your team and keep a complete audit trail, from one secure workspace.'),
      h('div', { class: 'auth-points' },
        h('div', null, icon('shield', { size: 20 }), 'Workspace isolation and role-based access'),
        h('div', null, icon('lock', { size: 20 }), 'Two-step verification for owners and admins'),
        h('div', null, icon('clock', { size: 20 }), 'Tamper-evident audit history of every action'))),
    h('div', { class: 'waveform', 'aria-hidden': 'true' }, ...Array.from({ length: 16 }, () => h('span'))));
}

export function authLayout(...card) {
  return h('div', { class: 'auth' }, brandPanel(), h('main', { class: 'auth-panel', id: 'main' }, h('div', { class: 'auth-card' }, ...card)));
}

export function errorBox() {
  const box = h('div', { 'aria-live': 'assertive' });
  return { el: box, show: (msg) => mount(box, msg ? banner('bad', msg) : ''), };
}

export function loginView(ctx) {
  const email = field({ label: 'Email', name: 'email', type: 'email', autocomplete: 'username', placeholder: 'you@company.com' });
  const password = field({ label: 'Password', name: 'password', type: 'password', autocomplete: 'current-password' });
  const err = errorBox();
  const submit = button({ label: 'Sign in', kind: 'primary', type: 'submit' });
  submit.classList.add('btn-block');
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); err.show('');
    await busy(submit, async () => {
      try {
        const result = await api.post('/auth/login', { email: email.input.value, password: password.input.value });
        if (result.status === 'mfa_required') { ctx.state.challenge = result; navigate('/verify'); return; }
        ctx.setSession(result); navigate('/');
      } catch (error) {
        if (error instanceof ApiError && applyFieldErrors(error, { email, password })) return;
        err.show(error.code === 'INVALID_CREDENTIALS' ? 'The email or password is incorrect.' : error.message);
      }
    });
  } }, err.el, email.el, password.el, h('div', { class: 'auth-forgot' }, h('a', { href: '#/forgot-password' }, 'Forgot your password?')), submit);
  const registerLink = ctx.state.config?.registration && ctx.state.config.registration !== 'closed'
    ? h('div', { class: 'auth-foot' }, ctx.state.config.registration === 'bootstrap' ? 'First time here? ' : 'New to the platform? ', h('a', { href: '#/register' }, ctx.state.config.registration === 'bootstrap' ? 'Create the administrator account' : 'Create an account'))
    : h('div', { class: 'auth-foot' }, 'Need access? Ask your workspace owner or platform administrator.');
  const view = authLayout(h('h2', null, 'Welcome back'), h('p', { class: 'sub' }, `Sign in to your ${PRODUCT_NAME} workspace.`), form, registerLink);
  queueMicrotask(() => email.input.focus());
  return view;
}

export function registerView(ctx) {
  const bootstrap = ctx.state.config?.registration === 'bootstrap';
  const name = field({ label: 'Full name', name: 'name', autocomplete: 'name' });
  const email = field({ label: 'Work email', name: 'email', type: 'email', autocomplete: 'username' });
  const password = field({ label: 'Password', name: 'password', type: 'password', autocomplete: 'new-password', hint: `Use at least ${ctx.state.config?.passwordMinLength ?? 12} characters. A short sentence of unrelated words works well.` });
  const meter = h('div', { class: 'meter', 'aria-hidden': 'true' }, h('span'));
  password.input.addEventListener('input', () => {
    const v = password.input.value; const score = v.length === 0 ? 0 : v.length < 12 ? 1 : v.length < 16 ? 2 : v.length < 22 ? 3 : 4;
    meter.className = `meter ${score ? `w${score}` : ''}`;
  });
  const err = errorBox();
  const submit = button({ label: bootstrap ? 'Create administrator account' : 'Create account', kind: 'primary', type: 'submit' });
  submit.classList.add('btn-block');
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); err.show('');
    await busy(submit, async () => {
      try {
        const result = await api.post('/auth/register', { name: name.input.value, email: email.input.value, password: password.input.value });
        ctx.setSession(result); navigate('/');
      } catch (error) {
        if (error instanceof ApiError && applyFieldErrors(error, { name, email, password })) { if (!error.fieldErrors().password && Array.isArray(error.details)) err.show(''); return; }
        err.show(error.message);
      }
    });
  } }, err.el, name.el, email.el, password.el, meter, submit);
  const view = authLayout(
    h('h2', null, bootstrap ? 'Set up your platform' : 'Create your account'),
    h('p', { class: 'sub' }, bootstrap ? 'The first account becomes the platform administrator. You will create your workspace next.' : 'Create an account to join or create a workspace.'),
    form, h('div', { class: 'auth-foot' }, 'Already have an account? ', h('a', { href: '#/login' }, 'Sign in')));
  queueMicrotask(() => name.input.focus());
  return view;
}

export function verifyView(ctx) {
  const challenge = ctx.state.challenge;
  if (!challenge) { queueMicrotask(() => navigate('/login')); return h('div'); }
  let recovery = false;
  const err = errorBox();
  const body = h('div');
  const submit = button({ label: 'Verify', kind: 'primary', type: 'submit' });
  submit.classList.add('btn-block');
  let input;
  const renderBody = () => {
    const f = recovery
      ? field({ label: 'Recovery code', name: 'recoveryCode', placeholder: 'xxxxx-xxxxx', autocomplete: 'off' })
      : field({ label: 'Six-digit code', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, cls: 'input-code', placeholder: '000000' });
    input = f;
    mount(body, f.el);
    f.input.focus();
  };
  renderBody();
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); err.show('');
    await busy(submit, async () => {
      try {
        const payload = recovery ? { challengeToken: challenge.challengeToken, recoveryCode: input.input.value.trim() } : { challengeToken: challenge.challengeToken, code: input.input.value.trim() };
        const result = await api.post('/auth/mfa/verify', payload);
        ctx.state.challenge = null; ctx.setSession(result); navigate('/');
      } catch (error) {
        err.show(error.code === 'INVALID_MFA_CODE' ? 'That code did not work. Check the code and try again.' : error.message);
        if (error.code === 'INVALID_MFA_CODE' && /expired/i.test(error.message)) setTimeout(() => navigate('/login'), 1500);
      }
    });
  } }, err.el, body, submit,
  h('button', { class: 'btn btn-ghost btn-block', type: 'button', onClick: () => { recovery = !recovery; err.show(''); renderBody(); } }, recovery ? 'Use my authenticator app instead' : 'Use a recovery code instead'));
  return authLayout(h('h2', null, 'Two-step verification'), h('p', { class: 'sub' }, recovery ? 'Enter one of your saved recovery codes.' : 'Enter the code from your authenticator app to finish signing in.'), form, h('div', { class: 'auth-foot' }, h('a', { href: '#/login' }, 'Back to sign in')));
}

export function changePasswordView(ctx) {
  const current = field({ label: 'Temporary password', name: 'currentPassword', type: 'password', autocomplete: 'current-password' });
  const next = field({ label: 'New password', name: 'newPassword', type: 'password', autocomplete: 'new-password', hint: 'At least 12 characters.' });
  const err = errorBox();
  const submit = button({ label: 'Change password and continue', kind: 'primary', type: 'submit' });
  submit.classList.add('btn-block');
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); err.show('');
    await busy(submit, async () => {
      try {
        await api.post('/auth/password/change', { currentPassword: current.input.value, newPassword: next.input.value });
        await ctx.refreshSession(); navigate('/');
      } catch (error) {
        if (error instanceof ApiError && applyFieldErrors(error, { currentPassword: current, newPassword: next })) return;
        err.show(error.message);
      }
    });
  } }, err.el, current.el, next.el, submit, h('button', { class: 'btn btn-ghost btn-block', type: 'button', onClick: () => ctx.signOut() }, 'Sign out'));
  return authLayout(h('h2', null, 'Choose a new password'), h('p', { class: 'sub' }, 'An administrator created your account with a temporary password. Set your own to continue.'), form);
}
