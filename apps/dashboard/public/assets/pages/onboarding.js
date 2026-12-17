import { h, icon, button, busy, field, selectField, banner, applyFieldErrors, mount } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { navigate } from '../lib/router.js';
import { mfaSetup } from './mfa-setup.js';

const COMMON_ZONES = ['Asia/Dhaka', 'Asia/Kolkata', 'Asia/Karachi', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Kuala_Lumpur', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'UTC'];

export const timezoneOptions = () => {
  let all = [];
  try { all = Intl.supportedValuesOf('timeZone'); } catch { /* older browsers */ }
  const rest = all.filter((z) => !COMMON_ZONES.includes(z));
  return [...COMMON_ZONES, ...rest].map((z) => ({ value: z, label: z.replace(/_/g, ' ') }));
};
export const LOCALE_OPTIONS = [{ value: 'bn-BD', label: 'Bangla (Bangladesh)' }, { value: 'en-US', label: 'English (United States)' }, { value: 'en-GB', label: 'English (United Kingdom)' }];

export function createWorkspaceView(ctx) {
  const canCreate = ctx.state.session.user.platformRole === 'super_admin' || ctx.state.config?.registration === 'open';
  if (!canCreate) {
    return h('div', { class: 'center-page' }, h('main', { class: 'center-card card card-pad', id: 'main' },
      h('div', { class: 'empty' }, h('div', { class: 'empty-mark' }, icon('building', { size: 26 })), h('h3', null, 'You are not part of a workspace yet'),
        h('p', null, 'Ask a workspace owner or admin to add ', h('strong', null, ctx.state.session.user.email), ' as a member. You can sign in again once you have been added.'),
        h('div', { class: 'row-wrap' }, button({ label: 'Check again', onClick: async () => { await ctx.refreshSession(); ctx.rerender(); } }), button({ label: 'Sign out', kind: 'ghost', onClick: () => ctx.signOut() })))));
  }
  const name = field({ label: 'Business name', name: 'name', placeholder: 'Acme Store' });
  const tz = selectField({ label: 'Timezone', name: 'timezone', options: timezoneOptions(), value: 'Asia/Dhaka', hint: 'Calling hours, quiet hours and reports follow this timezone.' });
  const loc = selectField({ label: 'Voice language', name: 'locale', options: LOCALE_OPTIONS, value: 'bn-BD', hint: 'The default language for customer calls. The dashboard stays in English.' });
  const submit = button({ label: 'Create workspace', kind: 'primary', type: 'submit' });
  const err = h('div');
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); mount(err, '');
    await busy(submit, async () => {
      try {
        await api.post('/businesses', { name: name.input.value, timezone: tz.select.value, locale: loc.select.value });
        await ctx.refreshSession(); navigate('/');
      } catch (error) {
        if (error instanceof ApiError && applyFieldErrors(error, { name })) return;
        mount(err, banner('bad', error.message));
      }
    });
  } }, err, name.el, h('div', { class: 'form-grid' }, tz.el, loc.el), h('div', { class: 'row' }, button({ label: 'Sign out', kind: 'ghost', onClick: () => ctx.signOut() }), ctx.state.session.user.platformRole === 'super_admin' && button({ label: 'Platform administration', kind: 'ghost', onClick: () => navigate('/platform/users') }), h('div', { class: 'spacer' }), submit));
  queueMicrotask(() => name.input.focus());
  return h('div', { class: 'center-page' }, h('main', { class: 'center-card card card-pad', id: 'main' },
    h('div', { class: 'stack' }, h('div', null, h('h1', null, 'Create your workspace'), h('p', { class: 'muted' }, 'A workspace holds your team, integrations, calls and settings. You become its owner.')), form)));
}

/** Full-page gate shown when a privileged role has not enabled two-step verification yet. */
export function mfaGateView(ctx) {
  return h('div', { class: 'center-page' }, h('main', { class: 'center-card card card-pad', id: 'main' },
    h('div', { class: 'stack' },
      h('div', { class: 'row' }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, icon('shield', { size: 18 })), h('div', null, h('h1', null, 'Turn on two-step verification'), h('p', { class: 'muted' }, 'Required for owners, admins and platform administrators.'))),
      banner('info', 'This protects workspace settings, team access and the audit log. It takes about a minute.'),
      mfaSetup({ onDone: async () => { await ctx.refreshSession(); ctx.rerender(); } }),
      h('div', { class: 'row' }, button({ label: 'Sign out', kind: 'ghost', onClick: () => ctx.signOut() })))));
}
