import { h, banner, button } from './ui.js';
import { api } from './api.js';
import { navigate } from './router.js';
import { meter } from './voice-ui.js';

const LINKS = { profile: '/settings/business', verification: '/settings/business', plan: '/billing/plan', website: '/integrations', provider: '/integrations', caller_id: '/settings/business', test_call: '/calls', team: '/team' };
const HINT = {
  workspace: 'Done when the workspace is created.', profile: 'Legal name, contact person and phone.', verification: 'Upload your trade licence for review.', plan: 'Start a free trial or choose a plan.',
  website: 'Register the website that sends orders.', provider: 'Add a voice provider account for live calls.', caller_id: 'Ask for the number customers will see.', test_call: 'Place a call in the test environment first.', team: 'Invite the people who will help.',
};

/** The setup checklist card. Returns null when everything required is done. */
export async function setupChecklistCard(ctx) {
  if (!ctx.can('settings.read')) return null;
  let c;
  try { c = await api.get(`/businesses/${ctx.active().businessId}/onboarding`); } catch { return null; }
  if (c.readyForLive && c.percent === 100) return null;
  const rows = c.steps.filter((s) => !s.notRequired).map((s) => h('li', { class: `check ${s.done ? 'is-done' : ''}`, 'data-testid': `step-${s.id}` },
    h('span', { class: 'tick', 'aria-hidden': 'true' }, s.done ? 'Done' : ''),
    h('div', { class: 'grow' }, h('strong', null, s.label, s.required ? '' : ' (optional)'), h('div', { class: 'muted' }, HINT[s.id])),
    !s.done && LINKS[s.id] ? button({ label: 'Open', size: 'sm', onClick: () => navigate(LINKS[s.id]) }) : null));
  return h('section', { class: 'card', 'data-testid': 'setup-checklist' },
    h('div', { class: 'card-head' }, h('div', null, h('h3', null, c.readyForLive ? 'Almost there' : 'Get ready for live calls'), h('p', null, c.readyForLive ? 'Everything required is done.' : 'Finish the required steps to turn on live calling.')), h('span', { class: 'badge badge-accent' }, `${c.percent}% complete`)),
    h('div', { class: 'card-pad' }, meter(c.percent / 100, 'accent', 'Setup progress'), h('ol', { class: 'checklist' }, ...rows)));
}

/** A banner for the top of every page when the plan needs attention. Null when it does not. */
export function planBanner(plan) {
  if (!plan || plan.unlimited) return null;
  const link = (text) => h('a', { href: '#/billing/plan' }, text);
  if (plan.restricted) return banner('bad', h('span', null, 'Live calling and messaging are off. ', plan.status === 'suspended' ? 'An invoice is overdue. ' : plan.status === 'expired' ? 'The free trial ended. ' : '', link('Open billing'), '.'));
  if (plan.status === 'past_due') return banner('warn', h('span', null, 'An invoice is overdue. Pay it by ', String(plan.graceEndsAt).slice(0, 10), ' to keep live calling on. ', link('Open billing'), '.'));
  if (plan.status === 'trialing' && plan.trialDaysLeft <= 7) return banner('warn', h('span', null, `Your free trial ends in ${plan.trialDaysLeft} day${plan.trialDaysLeft === 1 ? '' : 's'}. `, link('Choose a plan'), ' to keep live calling on.'));
  return null;
}

/** Apply the workspace branding: accent colour, workspace name and logo in the sidebar. */
export function applyBranding(b) {
  const root = document.documentElement.style;
  const hex = /^#[0-9a-f]{6}$/i.test(b?.accentColor ?? '') ? b.accentColor : null;
  if (hex) {
    const n = parseInt(hex.slice(1), 16); const rgb = `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
    root.setProperty('--accent', hex); root.setProperty('--accent-2', hex); root.setProperty('--accent-soft', `rgba(${rgb}, .12)`); root.setProperty('--accent-line', `rgba(${rgb}, .4)`);
  } else for (const k of ['--accent', '--accent-2', '--accent-soft', '--accent-line']) root.removeProperty(k);
  const mark = document.querySelector('.ws-mark'); const name = document.querySelector('.ws-name');
  if (mark && b) { mark.replaceChildren(b.logoDataUrl ? Object.assign(document.createElement('img'), { src: b.logoDataUrl, alt: '' }) : (b.effectiveName?.[0] ?? '?').toUpperCase()); mark.classList.toggle('has-logo', Boolean(b.logoDataUrl)); }
  if (name && b?.effectiveName) name.textContent = b.effectiveName;
}
