import { businessTab, brandingTab } from './business-setup.js';
import { supportTab } from './support.js';
import { h, icon, badge, banner, pageHead, skeleton, emptyState, errorState, button, busy, field, selectField, applyFieldErrors, openModal, confirmDialog, toast, tabs, mount, copyText } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { navigate } from '../lib/router.js';
import { ROLE_LABELS, isPrivilegedRole } from '/shared/contracts/index.mjs';
import { formatDateTime, timeAgo, titleCase } from '../lib/format.js';
import { timezoneOptions, LOCALE_OPTIONS } from './onboarding.js';
import { mfaSetup } from './mfa-setup.js';

import { privacyTab } from './privacy.js';
import { notificationSettingsTab } from './notification-settings.js';

export async function settingsPage(ctx, el, tabId) {
  const available = [
    ctx.can('business.read') && { id: 'workspace', label: 'Workspace' },
    ctx.can('settings.read') && { id: 'business', label: 'Business profile' },
    ctx.can('settings.read') && { id: 'branding', label: 'Branding' },
    ctx.can('support.read') && { id: 'support', label: 'Support' },
    { id: 'profile', label: 'Profile' },
    { id: 'security', label: 'Security' },
    ctx.can('audit.read') && { id: 'audit', label: 'Audit log' },
    ctx.can('settings.read') && { id: 'notifications', label: 'Notifications' },
    ctx.can('settings.read') && { id: 'privacy', label: 'Data and privacy' },
  ].filter(Boolean);
  const current = available.find((t) => t.id === tabId)?.id ?? available[0].id;
  const body = h('div');
  const views = { business: businessTab, branding: brandingTab, support: supportTab, workspace: workspaceTab, profile: profileTab, security: securityTab, audit: auditTab, notifications: notificationSettingsTab, privacy: privacyTab };
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Settings', description: 'Your workspace, your account and everything that protects them.' }), tabs(available, current, (id) => { history.replaceState(null, '', `#/settings/${id}`); show(id); }), body));
  async function show(id) { mount(body, h('div', { class: 'card card-pad' }, skeleton(4))); try { await views[id](ctx, body); } catch (e) { mount(body, errorState(e, () => show(id))); } }
  show(current);
}

/* ---------------- workspace ---------------- */
async function workspaceTab(ctx, body) {
  const active = ctx.active();
  const { business } = await api.get(`/businesses/${active.businessId}`);
  const editable = ctx.can('business.update');
  const name = field({ label: 'Business name', name: 'name', value: business.name, readonly: !editable });
  const tz = selectField({ label: 'Timezone', name: 'timezone', options: timezoneOptions(), value: business.timezone, hint: 'Calling hours, quiet hours (23:00 to 07:00 by default) and reports follow this timezone.' });
  const loc = selectField({ label: 'Voice language', name: 'locale', options: LOCALE_OPTIONS, value: business.locale, hint: 'Default language for customer calls.' });
  if (!editable) { tz.select.disabled = true; loc.select.disabled = true; }
  const save = button({ label: 'Save changes', kind: 'primary', type: 'submit', disabled: !editable });
  const form = h('form', { class: 'card', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); name.setError('');
    await busy(save, async () => {
      try {
        await api.patch(`/businesses/${active.businessId}`, { name: name.input.value, timezone: tz.select.value, locale: loc.select.value });
        await ctx.refreshSession(); ctx.rerender(); toast({ title: 'Workspace updated' });
      } catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(err, { name })) toast({ title: 'Could not save', body: err.message, kind: 'bad' }); }
    });
  } },
  h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'Workspace'), h('p', null, editable ? 'Visible to everyone in this workspace.' : 'Only owners and admins can change these settings.'))),
  h('div', { class: 'card-body stack' }, name.el, h('div', { class: 'form-grid' }, tz.el, loc.el),
    h('dl', { class: 'kv' }, h('dt', null, 'Address'), h('dd', null, h('code', null, business.slug)), h('dt', null, 'Status'), h('dd', null, badge(business.status === 'active' ? 'Active' : 'Suspended', business.status === 'active' ? 'ok' : 'bad')), h('dt', null, 'Created'), h('dd', null, formatDateTime(business.createdAt, business.timezone)))),
  editable && h('div', { class: 'card-foot' }, save));
  const leave = h('div', { class: 'card danger-zone' }, h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'Leave workspace'), h('p', null, 'You will lose access immediately. The last owner cannot leave.'))),
    h('div', { class: 'card-foot' }, button({ label: 'Leave workspace', kind: 'danger', onClick: async () => {
      if (!(await confirmDialog({ title: `Leave ${business.name}?`, message: 'You will need to be added again to regain access.', confirmLabel: 'Leave workspace', danger: true }))) return;
      try { await api.post(`/businesses/${active.businessId}/leave`); await ctx.refreshSession(); toast({ title: 'You left the workspace' }); navigate('/'); ctx.rerender(); } catch (err) { toast({ title: 'Could not leave', body: err.message, kind: 'bad' }); }
    } })));
  mount(body, h('div', { class: 'stack' }, form, leave));
}

/* ---------------- profile ---------------- */
async function profileTab(ctx, body) {
  const user = ctx.state.session.user;
  const name = field({ label: 'Full name', name: 'name', value: user.name, autocomplete: 'name' });
  const email = field({ label: 'Email', name: 'email', value: user.email, readonly: true, hint: 'Your email is your sign-in name. Contact a platform administrator to change it.' });
  const save = button({ label: 'Save profile', kind: 'primary', type: 'submit' });
  mount(body, h('form', { class: 'card', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); name.setError('');
    await busy(save, async () => {
      try { await api.patch('/users/me', { name: name.input.value }); await ctx.refreshSession(); ctx.rerender(); toast({ title: 'Profile updated' }); }
      catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(err, { name })) toast({ title: 'Could not save', body: err.message, kind: 'bad' }); }
    });
  } }, h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'Profile'), h('p', null, 'How you appear to your team.'))), h('div', { class: 'card-body stack' }, name.el, email.el), h('div', { class: 'card-foot' }, save)));
}

/* ---------------- security ---------------- */
async function securityTab(ctx, body) {
  const s = ctx.state.session;
  const privileged = s.user.platformRole === 'super_admin' || s.memberships.some((m) => isPrivilegedRole(m.role));
  const root = h('div', { class: 'stack' });
  mount(body, root);

  const mfaCard = h('div', { class: 'card' });
  const sessionsCard = h('div', { class: 'card' });

  function drawMfa() {
    const enabled = ctx.state.session.mfa.enabled;
    const remaining = ctx.state.session.mfa.recoveryCodesRemaining;
    mount(mfaCard,
      h('div', { class: 'card-head' }, icon('shield', { size: 20 }), h('div', null, h('h3', null, 'Two-step verification'), h('p', null, 'A code from your authenticator app, in addition to your password.')), h('div', { class: 'spacer' }), badge(enabled ? 'On' : 'Off', enabled ? 'ok' : 'warn')),
      h('div', { class: 'card-body stack' },
        enabled
          ? [h('p', null, `Recovery codes remaining: `, h('strong', { class: 'num' }, remaining), remaining <= 2 ? ' - consider generating new ones.' : ''),
            privileged && banner('info', 'Your role requires two-step verification, so it cannot be turned off.'),
            h('div', { class: 'row-wrap' }, button({ label: 'Generate new recovery codes', onClick: () => reauthDialog('Generate new recovery codes', 'Enter your password and a current code. The old recovery codes stop working.', async (password, code) => (await api.post('/auth/mfa/recovery-codes', { password, code })).recoveryCodes, true) }),
              button({ label: 'Turn off', kind: 'danger', disabled: privileged, onClick: () => reauthDialog('Turn off two-step verification', 'Enter your password and a current code to confirm.', async (password, code) => { await api.post('/auth/mfa/disable', { password, code }); return null; }) }))]
          : [banner(privileged ? 'warn' : 'info', privileged ? 'Required for your role. Set it up to use workspace settings, team and audit features.' : 'Recommended. It protects your account if your password is ever exposed.'),
            mfaSetup({ onDone: async () => { await ctx.refreshSession(); ctx.rerender(); } })]));
  }

  function reauthDialog(title, description, action, showCodes = false) {
    const password = field({ label: 'Password', name: 'password', type: 'password', autocomplete: 'current-password' });
    const code = field({ label: 'Authenticator code', name: 'code', inputmode: 'numeric', maxlength: 6, autocomplete: 'one-time-code', placeholder: '000000' });
    const err = h('div');
    const submit = button({ label: 'Confirm', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault(); mount(err, '');
      await busy(submit, async () => {
        try {
          const codes = await action(password.input.value, code.input.value.trim());
          dialog.close(); await ctx.refreshSession();
          if (showCodes && codes) showCodesDialog(codes); else toast({ title: 'Updated' });
          ctx.rerender();
        } catch (error) { mount(err, banner('bad', error.code === 'INVALID_CREDENTIALS' ? 'The password is incorrect.' : error.message)); }
      });
    } }, err, password.el, code.el);
    const dialog = openModal({ title, description, content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  function showCodesDialog(codes) {
    const d = openModal({ title: 'Your new recovery codes', description: 'Save them now. They are shown only once and each works one time.', content: h('div', { class: 'stack' }, h('div', { class: 'codes' }, ...codes.map((c) => h('span', null, c))), button({ label: 'Copy all', iconName: 'copy', size: 'sm', onClick: () => copyText(codes.join('\n'), 'Recovery codes copied') })), actions: [button({ label: 'Done', kind: 'primary', onClick: () => d.close() })] });
  }

  async function drawSessions() {
    mount(sessionsCard, h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'Signed-in devices'), h('p', null, 'Sign out any device you do not recognize.'))), h('div', { class: 'card-body' }, skeleton(3)));
    let items;
    try { items = (await api.get('/auth/sessions')).items; } catch (e) { mount(sessionsCard, errorState(e, drawSessions)); return; }
    mount(sessionsCard,
      h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'Signed-in devices'), h('p', null, 'Sign out any device you do not recognize.')), h('div', { class: 'spacer' }),
        items.length > 1 && button({ label: 'Sign out other devices', size: 'sm', kind: 'danger', onClick: async () => { await api.post('/auth/sessions/revoke-others'); toast({ title: 'Other devices signed out' }); drawSessions(); } })),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Device'), h('th', null, 'IP address'), h('th', null, 'Last active'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))),
        h('tbody', null, ...items.map((i) => h('tr', null,
          h('td', null, h('div', { class: 'row' }, icon('laptop', { size: 18 }), h('strong', null, i.deviceLabel), i.current && badge('This device', 'ok'))),
          h('td', { class: 'mono muted' }, i.ip ?? 'Unknown'), h('td', { class: 'muted' }, timeAgo(i.lastSeenAt)),
          h('td', { class: 'cell-actions' }, !i.current && button({ label: 'Sign out', size: 'sm', onClick: async () => { await api.del(`/auth/sessions/${i.id}`); toast({ title: 'Device signed out' }); drawSessions(); } }))))))));
  }

  const current = field({ label: 'Current password', name: 'currentPassword', type: 'password', autocomplete: 'current-password' });
  const next = field({ label: 'New password', name: 'newPassword', type: 'password', autocomplete: 'new-password', hint: 'At least 12 characters. Changing it signs out your other devices.' });
  const save = button({ label: 'Change password', kind: 'primary', type: 'submit' });
  const passwordCard = h('form', { class: 'card', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); current.setError(''); next.setError('');
    await busy(save, async () => {
      try { await api.post('/auth/password/change', { currentPassword: current.input.value, newPassword: next.input.value }); current.input.value = ''; next.input.value = ''; toast({ title: 'Password changed', body: 'Your other devices were signed out.' }); drawSessions(); }
      catch (err) { if (!(err instanceof ApiError) || !applyFieldErrors(err, { currentPassword: current, newPassword: next })) current.setError(err.message); }
    });
  } }, h('div', { class: 'card-head' }, icon('key', { size: 20 }), h('div', null, h('h3', null, 'Password'), h('p', null, 'Use a long, unique passphrase.'))), h('div', { class: 'card-body form-grid' }, current.el, next.el), h('div', { class: 'card-foot' }, save));

  mount(root, passwordCard, mfaCard, sessionsCard);
  drawMfa(); drawSessions();
}

/* ---------------- audit ---------------- */
const ACTION_GROUPS = [['', 'All actions'], ['auth.', 'Sign-in and security'], ['business.', 'Workspace'], ['member.', 'Team'], ['authz.denied', 'Denied requests'], ['pii.', 'Personal data access']];

async function auditTab(ctx, body) {
  const active = ctx.active();
  const tz = active.timezone;
  const names = new Map();
  if (ctx.can('members.read')) { try { for (const m of (await api.get(`/businesses/${active.businessId}/members`)).items) names.set(m.userId, m.name); } catch { /* names are optional */ } }
  let items = []; let cursor = null; const filters = { action: '', outcome: '', from: '', to: '' };
  const table = h('div', { class: 'table-wrap' }); const more = h('div', { class: 'row card-foot' }); const verifyBox = h('div');

  const query = (c) => {
    const p = new URLSearchParams({ limit: '25' });
    if (filters.action) p.set('action', filters.action);
    if (filters.outcome) p.set('outcome', filters.outcome);
    if (filters.from) p.set('from', new Date(`${filters.from}T00:00:00`).toISOString());
    if (filters.to) p.set('to', new Date(`${filters.to}T23:59:59.999`).toISOString());
    if (c) p.set('cursor', c);
    return p.toString();
  };
  const metaText = (m) => { const t = Object.entries(m ?? {}).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', '); return t.length > 90 ? `${t.slice(0, 90)}...` : t; };
  const outcomeBadge = (o) => badge(titleCase(o), o === 'success' ? 'ok' : o === 'denied' ? 'warn' : 'bad');

  function draw() {
    if (!items.length) { mount(table, emptyState({ iconName: 'clock', title: 'No audit entries match', text: 'Change the filters or perform an action in this workspace.' })); mount(more); more.classList.add('hidden'); return; }
    mount(table, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['When', 'Who', 'Action', 'Details', 'Result'].map((c) => h('th', null, c)))),
      h('tbody', null, ...items.map((e) => h('tr', null,
        h('td', { class: 'muted num' }, formatDateTime(e.occurredAt, tz)),
        h('td', null, e.actorUserId ? (names.get(e.actorUserId) ?? h('span', { class: 'mono muted' }, e.actorUserId.slice(0, 8))) : h('span', { class: 'muted' }, 'System')),
        h('td', null, h('code', null, e.action)),
        h('td', { class: 'muted', title: e.correlationId ?? '' }, metaText(e.metadata)),
        h('td', null, outcomeBadge(e.outcome)))))));
    more.classList.toggle('hidden', !cursor);
    mount(more, h('span', { class: 'muted' }, `${items.length} entries shown`), h('div', { class: 'spacer' }), button({ label: 'Load more', size: 'sm', onClick: () => load(true) }));
  }
  async function load(append = false) {
    try {
      const r = await api.get(`/businesses/${active.businessId}/audit-logs?${query(append ? cursor : null)}`);
      items = append ? [...items, ...r.items] : r.items; cursor = r.nextCursor; draw();
    } catch (e) { mount(table, errorState(e, () => load(false))); }
  }
  async function verify() {
    try {
      const r = await api.get(`/businesses/${active.businessId}/audit-logs/verify`);
      mount(verifyBox, r.valid ? banner('ok', h('strong', null, 'Audit log verified. '), `${r.checked} entries checked; none were changed or removed.`) : banner('bad', h('strong', null, 'Integrity problem. '), `The chain breaks at entry ${r.firstBrokenSeq}. Contact your platform administrator.`));
    } catch (e) { mount(verifyBox, banner('bad', e.message)); }
  }
  const sel = (label, key, options) => selectField({ label, name: key, small: true, value: filters[key], options, onChange: (v) => { filters[key] = v; load(); } }).el;
  const date = (label, key) => h('input', { class: 'input', type: 'date', 'aria-label': label, onChange: (e) => { filters[key] = e.target.value; load(); } });
  mount(body, h('div', { class: 'stack' }, verifyBox,
    h('div', { class: 'card' }, h('div', { class: 'toolbar' }, sel('Action', 'action', ACTION_GROUPS.map(([v, l]) => ({ value: v, label: l }))), sel('Result', 'outcome', [['', 'Any result'], ['success', 'Success'], ['failure', 'Failure'], ['denied', 'Denied']].map(([v, l]) => ({ value: v, label: l }))),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, 'From'), date('From date', 'from'), h('span', { class: 'muted' }, 'To'), date('To date', 'to')), h('div', { class: 'spacer' }),
      ctx.can('audit.verify') && button({ label: 'Verify integrity', iconName: 'shield', size: 'sm', onClick: verify })), table, more)));
  await load();
}
