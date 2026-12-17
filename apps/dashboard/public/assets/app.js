import { h, mount, toast, icon, skeleton, errorState, emptyState } from './lib/ui.js';
import { api, onUnauthenticated } from './lib/api.js';
import { PRODUCT_NAME } from './lib/brand.js';
import { navigate, onRoute, parseHash } from './lib/router.js';
import { loginView, registerView, verifyView, changePasswordView } from './pages/auth.js';
import { createWorkspaceView, mfaGateView } from './pages/onboarding.js';
import { createShell } from './pages/shell.js';
import { overviewPage } from './pages/overview.js';
import { teamPage } from './pages/team.js';
import { integrationsPage } from './pages/integrations.js';
import { eventsPage } from './pages/events.js';
import { settingsPage } from './pages/settings.js';
import { platformPage } from './pages/platform.js';
import { callsPage } from './pages/calls.js';
import { campaignsPage } from './pages/campaigns.js';
import { voiceStudioPage } from './pages/voice-studio.js';
import { customersPage } from './pages/customers.js';
import { analyticsPage } from './pages/analytics.js';
import { usagePage } from './pages/usage.js';
import { agentsPage } from './pages/agents.js';
import { liveMonitorPage } from './pages/live-monitor.js';
import { workflowsPage } from './pages/workflows.js';
import { modulePage } from './pages/module-page.js';
import { forgotPasswordView, resetPasswordView, verifyEmailView, inviteView } from './pages/saas-auth.js';
import { sandboxPayPage } from './pages/billing-tabs.js';
import { applyBranding, planBanner } from './lib/setup-ui.js';
import { MODULES } from './pages/modules.js';

const state = { config: null, session: null, challenge: null };
let shell = null;
let shellKey = null;

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('va-theme', theme); } catch { /* storage may be unavailable */ }
}
function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem('va-theme'); } catch { /* ignore */ }
  document.documentElement.dataset.theme = saved ?? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

const ctx = {
  state,
  setSession(info) { state.session = info; },
  async refreshSession() { state.session = await api.get('/session'); },
  /** The plan status shown as a banner on every page for people who can see billing. Cached for a minute. */
  async refreshPlanStatus() {
    state.plan = null; state.planAt = 0;
    if (!state.session?.activeBusinessId || !ctx.can('billing.read')) return;
    try { state.plan = (await api.get(`/businesses/${state.session.activeBusinessId}/billing`)).subscription; state.planAt = Date.now(); } catch { state.plan = null; }
    const slot = document.querySelector('.plan-banner-slot'); if (slot) mount(slot, planBanner(state.plan) ?? '');
  },
  /** The workspace branding: accent colour, name and logo. */
  async refreshBranding() {
    state.branding = null;
    if (state.session?.activeBusinessId && ctx.can('settings.read')) { try { state.branding = (await api.get(`/businesses/${state.session.activeBusinessId}/branding`)).branding; } catch { state.branding = null; } }
    applyBranding(state.branding);
  },
  rerender: () => render(true),
  can: (permission) => Boolean(state.session?.permissions.includes(permission)),
  canAny: (list) => list.some((p) => ctx.can(p)),
  active() {
    const s = state.session;
    const m = s.memberships.find((x) => x.businessId === s.activeBusinessId) ?? s.memberships[0];
    return m ?? { businessId: null, businessName: 'Platform', role: 'platform_super_admin', timezone: 'UTC' };
  },
  async signOut() {
    try { await api.post('/auth/logout'); } catch { /* already signed out */ }
    api.clearCsrf(); state.session = null; shell = null; shellKey = null;
    navigate('/login'); render(true);
  },
  toggleTheme() {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    const btn = document.querySelector('[aria-label="Toggle dark mode"]');
    if (btn) btn.replaceChildren(icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', { size: 18 }));
  },
};

const PAGES = {
  '': { title: 'Overview', id: 'overview', run: (el) => overviewPage(ctx, el) },
  overview: { title: 'Overview', id: 'overview', run: (el) => overviewPage(ctx, el) },
  team: { title: 'Team and Roles', id: 'team', permission: 'members.read', run: (el) => teamPage(ctx, el) },
  integrations: { title: 'Integrations', id: 'integrations', permission: 'integrations.read', run: (el, tab) => integrationsPage(ctx, el, tab) },
  'orders-events': { title: 'Orders and Events', id: 'orders-events', permission: 'events.read', run: (el, tab) => eventsPage(ctx, el, tab) },
  // an agent has no access to the call list, so the Calls entry opens their own console of transferred calls
  calls: { title: 'Calls', id: 'calls', run: (el, tab) => (ctx.can('calls.read') ? callsPage(ctx, el, tab) : agentsPage(ctx, el, 'console')) },
  'live-monitor': { title: 'Live Monitor', id: 'live-monitor', permission: 'monitor.read', run: (el, tab) => liveMonitorPage(ctx, el, tab) },
  agents: { title: 'Agents', id: 'agents', run: (el, tab) => agentsPage(ctx, el, tab) },
  workflows: { title: 'Workflows', id: 'workflows', permission: 'workflows.read', run: (el, tab, itemId) => workflowsPage(ctx, el, tab, itemId) },
  campaigns: { title: 'Campaigns', id: 'campaigns', permission: 'campaigns.read', run: (el) => campaignsPage(ctx, el) },
  'voice-studio': { title: 'Voice Studio', id: 'voice-studio', permission: 'voice.read', run: (el, tab) => voiceStudioPage(ctx, el, tab) },
  customers: { title: 'Customers and Contact Policy', id: 'customers', run: (el, tab) => customersPage(ctx, el, tab) },
  analytics: { title: 'Analytics', id: 'analytics', permission: 'analytics.read', run: (el, tab) => analyticsPage(ctx, el, tab) },
  billing: { title: 'Usage and Billing', id: 'billing', permission: 'billing.read', run: (el, tab) => usagePage(ctx, el, tab) },
  pay: { title: 'Payment', id: 'billing', permission: 'billing.manage', run: (el, gateway, paymentId) => sandboxPayPage(ctx, el, paymentId) },
};

function notFound() {
  return h('div', { class: 'card' }, emptyState({ iconName: 'search', title: 'Page not found', text: 'That page does not exist. Use the menu to continue.', action: h('a', { class: 'btn', href: '#/' }, 'Go to overview') }));
}

async function renderPage(route) {
  const first = route.segments[0] ?? '';
  const container = h('div');
  shell.content.classList.toggle('wide', first === 'workflows' && route.segments[1] === 'edit'); // the builder uses the whole width
  mount(shell.content, container);
  const slot = h('div', { class: 'plan-banner-slot' });
  shell.content.prepend(slot);
  if (!state.plan || Date.now() - (state.planAt ?? 0) > 60_000) ctx.refreshPlanStatus(); else mount(slot, planBanner(state.plan) ?? '');
  mount(container, skeleton(4));
  let title; let navId = first;
  try {
    if (first === 'settings') { title = 'Settings'; await settingsPage(ctx, container, route.segments[1]); }
    else if (first === 'platform') { title = 'Platform administration'; navId = null; await platformPage(ctx, container, route.segments[1]); }
    else if (PAGES[first]) {
      const page = PAGES[first]; title = page.title; navId = page.id;
      if (page.permission && !ctx.can(page.permission)) mount(container, h('div', { class: 'card' }, emptyState({ iconName: 'lock', title: 'Access restricted', text: 'Your role does not include this area.' })));
      else await page.run(container, route.segments[1], route.segments[2]);
    } else if (MODULES[first]) { title = MODULES[first].title; mount(container, modulePage(ctx, first)); }
    else { title = 'Not found'; navId = null; mount(container, notFound()); }
  } catch (error) {
    title ??= 'Error';
    if (error.code === 'MFA_ENROLLMENT_REQUIRED') { await ctx.refreshSession(); render(true); return; }
    mount(container, errorState(error, () => renderPage(route)));
  }
  shell.setActive(navId ?? '', title);
  shell.content.focus({ preventScroll: true });
}

function render(force = false) {
  const route = parseHash();
  const first = route.segments[0] ?? '';
  const app = document.getElementById('app');
  const s = state.session;

  if (['forgot-password', 'reset-password', 'verify-email', 'invite'].includes(first)) {
    shell = null; shellKey = null;
    const token = route.segments[1] ?? '';
    mount(app, first === 'forgot-password' ? forgotPasswordView(ctx) : first === 'reset-password' ? resetPasswordView(ctx, token) : first === 'verify-email' ? verifyEmailView(ctx, token) : inviteView(ctx, token));
    return;
  }
  let pendingInvite = null;
  try { pendingInvite = sessionStorage.getItem('va-invite'); } catch { /* storage blocked */ }
  if (s && pendingInvite) { navigate(`/invite/${pendingInvite}`); return; }

  if (!s) {
    shell = null; shellKey = null;
    document.title = `Sign in - ${PRODUCT_NAME}`;
    mount(app, first === 'register' ? registerView(ctx) : first === 'verify' ? verifyView(ctx) : loginView(ctx));
    return;
  }
  if (['login', 'register', 'verify'].includes(first)) { navigate('/'); return; }
  shell = shell && !force ? shell : null;
  if (s.user.mustChangePassword) { shell = null; mount(app, changePasswordView(ctx)); return; }
  if (s.memberships.length === 0 && first !== 'platform') { shell = null; mount(app, createWorkspaceView(ctx)); return; }
  if (s.mfa.enrollmentRequired) { shell = null; document.title = `Two-step verification - ${PRODUCT_NAME}`; mount(app, mfaGateView(ctx)); return; }

  const key = JSON.stringify([s.user.id, s.user.name, s.activeBusinessId, s.memberships.map((m) => [m.businessId, m.role, m.businessName]), s.permissions.length]);
  if (!shell || key !== shellKey || force) { shell = createShell(ctx); shellKey = key; mount(app, shell.el); state.plan = null; ctx.refreshBranding(); }
  renderPage(route);
}

onUnauthenticated(() => {
  if (!state.session) return;
  state.session = null; shell = null; shellKey = null; api.clearCsrf();
  toast({ title: 'You were signed out', body: 'Your session ended. Sign in again to continue.', kind: 'info' });
  navigate('/login'); render(true);
});

async function boot() {
  initTheme();
  state.config = await api.get('/auth/config').catch(() => ({ registration: 'closed', passwordMinLength: 12 }));
  try { state.session = await api.get('/session'); } catch { state.session = null; }
  onRoute(() => render());
  render(true);
}
boot();
