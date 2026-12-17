import { h, clear, mount } from './h.js';
import { icon } from './icons.js';
import { initials, avatarTone } from './format.js';

let fieldCounter = 0;

export function toast({ title, body, kind = 'ok', timeout = 5000 }) {
  const root = document.getElementById('toasts');
  const name = { ok: 'check', bad: 'alert', info: 'info' }[kind];
  const el = h('div', { class: `toast ${kind}`, role: kind === 'bad' ? 'alert' : 'status' }, icon(name, { size: 20 }), h('div', null, h('div', { class: 't-title' }, title), body && h('div', { class: 't-body' }, body)));
  root.append(el);
  const remove = () => { el.classList.add('leaving'); setTimeout(() => el.remove(), 260); };
  setTimeout(remove, timeout);
  el.addEventListener('click', remove);
}

export const badge = (text, kind = 'plain') => h('span', { class: `badge badge-${kind}` }, text);
export const avatar = (name, small = false) => h('span', { class: `avatar ${avatarTone(name)} ${small ? 'avatar-sm' : ''}`, 'aria-hidden': 'true' }, initials(name));

export function banner(kind, ...content) {
  const name = { info: 'info', warn: 'alert', bad: 'alert', ok: 'check' }[kind];
  return h('div', { class: `banner banner-${kind}`, role: kind === 'bad' ? 'alert' : 'note' }, icon(name, { size: 18 }), h('div', null, ...content));
}

export function pageHead({ title, description, actions }) {
  return h('div', { class: 'page-head' }, h('div', null, h('h1', null, title), description && h('p', null, description)), h('div', { class: 'spacer' }), actions && h('div', { class: 'row-wrap' }, actions));
}

export function emptyState({ iconName = 'inbox', title, text, action }) {
  return h('div', { class: 'empty' }, h('div', { class: 'empty-mark' }, icon(iconName, { size: 26 })), h('h3', null, title), text && h('p', null, text), action);
}

export function skeleton(lines = 3) {
  return h('div', { class: 'stack-sm', 'aria-hidden': 'true' }, ...Array.from({ length: lines }, (_, i) => h('div', { class: `skeleton sk-line ${['w80', 'w60', 'w40'][i % 3]}` })), h('div', { class: 'skeleton sk-block' }));
}

export function errorState(error, retry) {
  return h('div', { class: 'card' }, emptyState({ iconName: 'alert', title: 'Something went wrong', text: error?.message ?? 'The request failed.', action: retry && h('button', { class: 'btn', onClick: retry, type: 'button' }, 'Try again') }));
}

export function button({ label, iconName, kind = 'default', size, type = 'button', onClick, disabled }) {
  const cls = ['btn', kind === 'primary' && 'btn-primary', kind === 'ghost' && 'btn-ghost', kind === 'danger' && 'btn-danger', kind === 'danger-solid' && 'btn-danger-solid', size === 'sm' && 'btn-sm'].filter(Boolean).join(' ');
  return h('button', { class: cls, type, onClick, disabled }, iconName && icon(iconName, { size: 16 }), label && h('span', null, label));
}

/** Disable a button and show a spinner while `fn` runs. */
export async function busy(btn, fn) {
  const original = [...btn.childNodes];
  btn.disabled = true;
  btn.replaceChildren(h('span', { class: 'spin', 'aria-hidden': 'true' }), h('span', { class: 'sr-only' }, 'Working'));
  try { return await fn(); } finally { btn.replaceChildren(...original); btn.disabled = false; }
}

export function field({ label, name, type = 'text', value = '', hint, autocomplete, placeholder, readonly, inputmode, maxlength, required = true, cls = '' }) {
  const id = `f-${name}-${++fieldCounter}`;
  const input = h('input', { class: `input ${cls}`.trim(), id, name, type, value, autocomplete, placeholder, readonly, inputmode, maxlength, required: required && !readonly, 'aria-describedby': `${id}-e` });
  const error = h('div', { class: 'error', id: `${id}-e`, role: 'alert' });
  const el = h('div', { class: 'field' }, h('label', { for: id }, label), input, hint && h('div', { class: 'hint' }, hint), error);
  return { el, input, setError(message) { error.textContent = message ?? ''; input.setAttribute('aria-invalid', message ? 'true' : 'false'); } };
}

export function selectField({ label, name, options, value, hint, small = false, onChange }) {
  const id = `s-${name}-${++fieldCounter}`;
  const select = h('select', { class: `select ${small ? 'select-sm' : ''}`.trim(), id, name, 'aria-label': small ? label : undefined, onChange: onChange ? (e) => onChange(e.target.value) : undefined },
    ...options.map((o) => h('option', { value: o.value, selected: o.value === value ? true : undefined }, o.label)));
  if (value !== undefined) select.value = value;
  const el = small ? select : h('div', { class: 'field' }, h('label', { for: id }, label), select, hint && h('div', { class: 'hint' }, hint));
  return { el, select };
}

/** Apply server field errors to form fields; return true when something was applied. */
export function applyFieldErrors(error, fields) {
  const map = error.fieldErrors?.() ?? {};
  let applied = false;
  for (const [name, f] of Object.entries(fields)) { f.setError(map[name]); if (map[name]) applied = true; }
  return applied;
}

export function copyText(text, label = 'Copied') {
  return navigator.clipboard.writeText(text).then(() => toast({ title: label, kind: 'ok', timeout: 2200 })).catch(() => toast({ title: 'Copy failed', body: 'Select the text and copy it manually.', kind: 'bad' }));
}

export function openModal({ title, description, content, actions, wide = false }) {
  const previous = document.activeElement;
  const titleId = `m-${++fieldCounter}`;
  const back = h('div', { class: 'modal-back' });
  const modal = h('div', { class: wide ? 'modal modal-wide' : 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('div', { class: 'modal-head' }, h('h3', { id: titleId }, title), description && h('p', null, description)),
    h('div', { class: 'modal-body' }, content),
    actions && h('div', { class: 'modal-foot' }, actions));
  back.append(modal);
  const close = () => { document.removeEventListener('keydown', onKey, true); back.remove(); previous?.focus?.(); };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    const f = [...modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((n) => !n.disabled && n.offsetParent !== null);
    if (!f.length) return;
    const first = f[0]; const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  document.body.append(back);
  (modal.querySelector('input, select') ?? modal.querySelector('button'))?.focus();
  return { close, modal };
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const done = (value) => { dialog.close(); resolve(value); };
    const dialog = openModal({
      title, description: message, content: h('div'),
      actions: [button({ label: 'Cancel', onClick: () => done(false) }), button({ label: confirmLabel, kind: danger ? 'danger-solid' : 'primary', onClick: () => done(true) })],
    });
  });
}

/** Dropdown menu anchored to `anchor`'s positioned parent. */
export function dropdown(anchor, items, { align = 'up' } = {}) {
  const parent = anchor.parentElement;
  let open = null;
  const close = () => { if (!open) return; open.remove(); open = null; anchor.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', onKey, true); };
  const outside = (e) => { if (open && !open.contains(e.target) && !anchor.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { close(); anchor.focus(); } };
  const toggle = () => {
    if (open) return close();
    open = h('div', { class: `menu ${align === 'right' ? 'menu-right' : 'menu-up'}`, role: 'menu' },
      ...items().map((item) => item.separator ? h('div', { class: 'menu-sep', role: 'separator' }) : item.label && !item.onSelect
        ? h('div', { class: 'menu-label' }, item.label)
        : h('button', { class: 'menu-item', role: 'menuitem', type: 'button', 'aria-current': item.current ? 'true' : undefined, onClick: () => { close(); item.onSelect(); } }, item.icon && icon(item.icon, { size: 16 }), h('span', null, item.text), item.hint && h('span', { class: 'spacer' }), item.hint && h('span', { class: 'faint' }, item.hint))));
    parent.append(open);
    anchor.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', onKey, true);
    open.querySelector('button')?.focus();
  };
  anchor.setAttribute('aria-haspopup', 'menu'); anchor.setAttribute('aria-expanded', 'false');
  anchor.addEventListener('click', toggle);
  return { close };
}

export function tabs(items, active, onChange) {
  const bar = h('div', { class: 'tabs', role: 'tablist' });
  const render = (current) => mount(bar, ...items.map((t) => h('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': t.id === current ? 'true' : 'false', onClick: () => { render(t.id); onChange(t.id); } }, t.label)));
  render(active);
  bar.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const ids = items.map((t) => t.id); const i = ids.indexOf(bar.querySelector('[aria-selected="true"]') ? items[[...bar.children].findIndex((c) => c.getAttribute('aria-selected') === 'true')].id : active);
    const next = ids[(i + (e.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length];
    render(next); onChange(next); bar.querySelector('[aria-selected="true"]').focus();
  });
  return bar;
}

export { h, clear, mount, icon };
