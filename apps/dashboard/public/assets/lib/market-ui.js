import { h, badge } from './ui.js';
import { bangla, meter } from './voice-ui.js';

// Shared pieces of the marketplace and language screens.

export const LANG_LABEL = { bn: 'Bangla', en: 'English', syl: 'Sylheti', ctg: 'Chittagonian', rkt: 'Rangpuri' };
export const langLabel = (code) => LANG_LABEL[code] ?? code;
export const KIND_LABEL = { workflow: 'Workflow', script_pack: 'Voice script pack' };
export const CATEGORY_LABEL = { order_confirmation: 'Order confirmation', delivery: 'Delivery', payments: 'Payments', appointments: 'Appointments and bookings', feedback: 'Feedback and surveys', support: 'Support and callbacks', marketing: 'Promotional follow-up', voice_scripts: 'Voice scripts', other: 'Other' };
export const REPORT_REASON_LABEL = { misleading: 'Misleading description', unsafe_wording: 'Unsafe or deceptive wording', private_data: 'Contains private data', spam: 'Spam or advertising', broken: 'Does not work', other: 'Something else' };
const STATUS = { in_review: ['In review', 'warn'], published: ['Published', 'ok'], rejected: ['Rejected', 'bad'], delisted: ['Delisted', 'plain'] };

export const statusBadge = (status) => badge(STATUS[status]?.[0] ?? status, STATUS[status]?.[1] ?? 'plain');
export const publisherBadge = (publisher) => (publisher.official ? badge('Official', 'accent') : badge('Community', 'plain'));
export const kindBadge = (kind) => badge(KIND_LABEL[kind] ?? kind, 'info');

/** Wording in the language it is spoken in: Bangla script uses the Bengali font, English does not. */
export const speech = (text, code = 'bn') => (code === 'en' ? h('span', { lang: 'en' }, text) : bangla(text));

export const ratingText = (r) => (r.count ? `${r.average.toFixed(1)} of 5, ${r.count} review${r.count === 1 ? '' : 's'}` : 'No reviews yet');
export const ratingBar = (r) => meter(r.average ? r.average / 5 : 0, 'accent', ratingText(r));

/** A list of what the installer must supply, with a mark for the ones that can be left empty. */
export function requirementsList(requirements) {
  if (!requirements?.length) return h('p', { class: 'muted' }, 'Nothing. This installs ready to simulate.');
  return h('ul', { class: 'plain-list' }, ...requirements.map((r) => h('li', null, `${r.text}`, ' ', h('span', { class: 'faint' }, `(${r.label}${r.optional ? ', optional' : ''})`))));
}

export const chips = (codes) => h('div', { class: 'chips' }, ...codes.map((c) => h('span', { class: 'chip' }, langLabel(c))));

/** Wording blocks of a listing in one language, with the Bangla wording as the fallback, the way a call would speak it. */
export function wordingBlocks(wording, code) {
  if (!wording.length) return h('p', { class: 'muted' }, 'This listing has no spoken wording.');
  return h('div', { class: 'stack-sm' }, ...wording.map((w) => {
    const own = code !== 'bn' ? w.translations?.[code] : null;
    return h('div', { class: 'mk-wording' }, h('div', { class: 'faint' }, `${w.label}${code !== 'bn' && !own ? ' (no wording in this language: Bangla is spoken)' : ''}`), h('div', { class: 'prompt-text' }, speech(own ?? w.text, own ? code : 'bn')));
  }));
}
