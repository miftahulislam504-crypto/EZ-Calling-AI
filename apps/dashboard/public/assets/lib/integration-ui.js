import { h, svg } from './h.js';
import { icon } from './icons.js';
import { badge, banner, button, copyText, openModal } from './ui.js';
import { titleCase } from './format.js';

// Shared pieces for the Integrations and Orders and Events pages.

export const EVENT_STATUS_KIND = { processed: 'ok', accepted: 'info', failed: 'bad', rejected: 'warn' };
export const DELIVERY_STATUS_KIND = { delivered: 'ok', pending: 'info', sending: 'info', retrying: 'warn', dead: 'bad', cancelled: 'plain' };
export const ORDER_STATUS_KIND = { PENDING: 'plain', CONFIRMATION_PENDING: 'info', CONFIRMED: 'ok', CANCELLATION_REQUESTED: 'warn', CANCELLED: 'bad', PROCESSING: 'info', SHIPPED: 'info', DELIVERED: 'ok' };
export const KEY_STATUS_KIND = { active: 'ok', revoked: 'bad', expired: 'warn' };
export const HEALTH_KIND = { ok: 'ok', warn: 'warn', fail: 'bad', idle: 'plain' };
export const HEALTH_LABEL = { ok: 'Healthy', warn: 'Attention', fail: 'Failing', idle: 'Idle' };

export const prettyStatus = (value) => titleCase(String(value ?? '').toLowerCase());
export const statusBadge = (map, value) => badge(prettyStatus(value), map[value] ?? 'plain');
export const envBadge = (environment) => badge(environment === 'live' ? 'Live' : 'Test', environment === 'live' ? 'accent' : 'info');
export const shortUrl = (url, max = 52) => (url.length > max ? `${url.slice(0, max - 1)}...` : url);

export function kvList(pairs) {
  return h('dl', { class: 'kv' }, ...pairs.filter(([, v]) => v !== undefined && v !== null && v !== false).flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
}

export function jsonBlock(value) {
  return h('pre', { class: 'codeblock', tabindex: '0' }, JSON.stringify(value, null, 2));
}

/** Code with a copy button. */
export function codeBlock(text, label) {
  return h('div', { class: 'code-wrap' },
    h('div', { class: 'code-head' }, h('span', null, label), button({ label: 'Copy', iconName: 'copy', kind: 'ghost', size: 'sm', onClick: () => copyText(text, 'Code copied') })),
    h('pre', { class: 'codeblock', tabindex: '0' }, text));
}

export function checkbox({ label, name, checked = false, hint }) {
  const input = h('input', { type: 'checkbox', name, checked: checked || undefined });
  return { input, el: h('label', { class: 'check-row' }, input, h('span', null, h('span', { class: 'check-label' }, label), hint && h('span', { class: 'hint' }, hint))) };
}

/**
 * A secret that is shown once. Resolves when the person confirms they stored it.
 * @param {{ title: string, description: string, label: string, secret: string, note?: string }} options
 */
export function showSecretOnce({ title, description, label, secret, note }) {
  return new Promise((resolve) => {
    const done = () => { dialog.close(); resolve(undefined); };
    const dialog = openModal({
      title, description,
      content: h('div', { class: 'stack' },
        banner('warn', h('strong', null, 'Copy it now. '), 'For security it is not shown again. If you lose it, rotate it to get a new one.'),
        h('div', { class: 'stack-sm' }, h('div', { class: 'faint' }, label), h('div', { class: 'secret-box secret-wide', 'data-testid': 'one-time-secret' }, secret)),
        note && h('p', { class: 'muted' }, note)),
      actions: [button({ label: 'Copy', iconName: 'copy', onClick: () => copyText(secret, 'Copied') }), button({ label: 'I have stored it', kind: 'primary', onClick: done })],
    });
  });
}

/** Bar chart of requests per hour. Rate-limited requests are stacked in the warning colour. */
export function usageChart(buckets) {
  const width = 480; const height = 96; const gap = 3;
  const max = Math.max(1, ...buckets.map((b) => b.requests));
  const barW = (width - gap * (buckets.length - 1)) / buckets.length;
  const total = buckets.reduce((t, b) => t + b.requests, 0);
  const bars = buckets.flatMap((b, i) => {
    const x = i * (barW + gap);
    const full = (b.requests / max) * (height - 8);
    const limited = (b.rateLimited / max) * (height - 8);
    return [
      svg('rect', { class: 'bar', x: x.toFixed(2), y: (height - full).toFixed(2), width: barW.toFixed(2), height: Math.max(full, b.requests ? 2 : 0).toFixed(2), rx: 3 }),
      b.rateLimited ? svg('rect', { class: 'bar bar-limited', x: x.toFixed(2), y: (height - full).toFixed(2), width: barW.toFixed(2), height: Math.max(limited, 2).toFixed(2), rx: 3 }) : null,
    ];
  });
  return svg('svg', { class: 'chart', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `${total} API requests in the last ${buckets.length} hours`, preserveAspectRatio: 'none' }, svg('line', { class: 'chart-base', x1: 0, y1: height - 0.5, x2: width, y2: height - 0.5 }), ...bars);
}

/** "Load more" row for cursor pagination. */
export function loadMoreRow(onClick) {
  return h('div', { class: 'load-more' }, button({ label: 'Load more', iconName: 'chevron', onClick }));
}

export const emptyTable = (iconName, title, text) => ({ iconName, title, text });
export { icon };
