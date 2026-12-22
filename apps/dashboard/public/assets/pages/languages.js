import { h, badge, banner, button, busy, field, selectField, openModal, confirmDialog, toast, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime } from '../lib/format.js';
import { checkbox, kvList } from '../lib/integration-ui.js';
import { speech } from '../lib/market-ui.js';
import { table, td, sectionHead } from '../lib/insights-ui.js';

const REVIEW = { reviewed: ['Reviewed', 'ok'], needs_review: ['Needs review', 'warn'], not_required: ['No review needed', 'plain'] };

/** The Languages tab of Voice Studio: which languages a workspace calls in, who signed off regional wording, and what a call to a given customer would use. */
export async function languagesTab(ctx, box, show, onOpenPrompts) {
  const base = `/businesses/${ctx.active().businessId}`; const tz = ctx.active().timezone;
  const canManage = ctx.can('languages.manage');
  const [r, cov] = await Promise.all([api.get(`${base}/languages`), ctx.can('workflows.read') ? api.get(`${base}/languages/coverage`).catch(() => null) : null]);
  const fail = (title) => (e) => toast({ title, body: e.details?.map((d) => d.message).join(' ') || e.message, kind: 'bad' });
  const act = (label, run, ok) => (ev) => busy(ev.currentTarget, async () => { try { await run(); toast({ title: ok }); show(); } catch (e) { fail(label)(e); } });
  const enabled = r.items.filter((i) => i.enabled);
  const unsigned = enabled.filter((i) => i.reviewRequired && i.reviewState !== 'reviewed');

  const defaultSel = selectField({ label: 'Default language', name: 'default', value: r.settings.defaultLanguage, options: enabled.map((i) => ({ value: i.code, label: i.label })), hint: 'Used when a customer has no language on record, or when the setting below is off.', onChange: (v) => { if (canManage) api.put(`${base}/languages/default`, { language: v }).then(() => { toast({ title: 'Default language changed' }); show(); }).catch((e) => { fail('Could not change the default')(e); show(); }); } });
  defaultSel.select.disabled = !canManage;
  const follow = checkbox({ label: 'Call each customer in their own language', name: 'follow', checked: r.settings.useCustomerLanguage, hint: 'When off, every call uses the default language.' });
  follow.input.disabled = !canManage; follow.input.addEventListener('change', () => api.put(`${base}/languages/settings`, { useCustomerLanguage: follow.input.checked }).then(() => toast({ title: 'Setting saved' })).catch((e) => { fail('Could not save')(e); show(); }));

  const card = (l) => {
    const [rl, rk] = REVIEW[l.reviewState];
    return h('section', { class: `card lang-card${l.isDefault ? ' is-default' : ''}`, 'data-testid': `language-${l.code}` },
      h('div', { class: 'card-head' }, h('div', null, h('h3', null, l.label), h('div', { class: 'lang-native' }, speech(l.nativeName, l.code === 'en' ? 'en' : 'bn'))),
        h('div', { class: 'row-wrap' }, l.enabled ? badge('On', 'ok') : badge('Off', 'plain'), l.isDefault && badge('Default', 'accent'), badge(l.kind === 'regional' ? 'Regional variety' : 'Standard', 'info'))),
      h('div', { class: 'card-body stack-sm' }, h('p', { class: 'muted' }, l.note),
        kvList([['Region', l.region], ['Spoken by', l.script === 'bengali' && l.kind === 'regional' ? 'Standard Bangla voice' : l.label], ['AI assistant', l.ai ? 'Available' : 'Not available: the keypad menu is used'],
          ...(l.enabled ? [['Review', rk === 'plain' ? rl : `${rl}${l.reviewerName ? `: ${l.reviewerName}, ${formatDateTime(l.reviewedAt, tz)}` : ''}`], ['Test calls', 'Use this language'], ['Live calls', l.usableLive ? 'Use this language' : 'Fall back to Bangla until the wording is reviewed'], ['Prompts', `${l.publishedPromptsCount} of ${l.promptsTotal} live`]] : [])]),
        l.reviewNote && h('p', { class: 'faint' }, l.reviewNote),
        h('div', { class: 'row-wrap wf-actions' },
          !l.enabled && canManage && button({ label: 'Turn on', kind: 'primary', size: 'sm', onClick: act('Could not turn the language on', () => api.post(`${base}/languages/${l.code}/enable`, {}), `${l.label} is on`) }),
          l.enabled && button({ label: 'See the prompts', size: 'sm', onClick: () => preview(l) }), l.enabled && ctx.can('voice.manage') && button({ label: 'Edit prompts', size: 'sm', onClick: () => onOpenPrompts(l.code) }),
          l.enabled && l.reviewRequired && canManage && (l.reviewState === 'reviewed' ? button({ label: 'Withdraw review', size: 'sm', onClick: act('Could not withdraw the review', () => api.del(`${base}/languages/${l.code}/review`), 'Review withdrawn') }) : button({ label: 'Record a review', size: 'sm', kind: 'primary', onClick: () => signOff(l) })),
          l.enabled && !l.isDefault && canManage && l.usableLive && button({ label: 'Make default', size: 'sm', onClick: act('Could not change the default', () => api.put(`${base}/languages/default`, { language: l.code }), 'Default language changed') }),
          l.enabled && !l.isDefault && l.code !== 'bn' && canManage && button({ label: 'Turn off', size: 'sm', onClick: async (ev) => { if (await confirmDialog({ title: `Turn off ${l.label}?`, message: 'Customers who speak it are called in the next language of its fallback list. Your prompts in this language are kept.', confirmLabel: 'Turn off', danger: true })) act('Could not turn the language off', () => api.post(`${base}/languages/${l.code}/disable`, {}), `${l.label} is off`)(ev); } }))));
  };

  async function preview(l) {
    let p; try { p = await api.get(`${base}/languages/${l.code}/preview`); } catch (e) { fail('Could not load the prompts')(e); return; }
    const rows = p.lines.map((x) => h('tr', null, h('td', null, x.label), h('td', null, speech(x.spoken, l.code === 'en' ? 'en' : 'bn'))));
    const dlg = openModal({ title: `${l.label} prompts as a call speaks them`, description: `Example order: ORD-10001, two of Product A, 1,200 taka. The voice is asked for ${p.speechLocale}.`, wide: true,
      content: h('div', { class: 'stack' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Prompt'), h('th', null, 'Spoken'))), h('tbody', null, ...rows))), p.platformLines && h('p', { class: 'faint' }, 'The lines the platform speaks itself (wrong key, silence, goodbye, no agent) also exist in this language.')),
      actions: [button({ label: 'Close', onClick: () => dlg.close() })] });
  }

  function signOff(l) {
    const name = field({ label: 'Name of the native speaker who read the wording', name: 'reviewer', placeholder: 'Full name', maxlength: 80 });
    const note = field({ label: 'Note (optional)', name: 'note', value: '', required: false, maxlength: 300, hint: 'For example: read all prompts aloud with a speaker from Sylhet.' });
    const sure = checkbox({ label: `A native ${l.label} speaker has read every prompt in the Prompts tab and found the wording correct and polite.`, name: 'sure' }); const err = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: `Record a review of ${l.label}`, description: 'Live calls use this language only after a named person confirms the wording. Publishing a new prompt in it withdraws the review. The review is written to the audit trail.',
      content: h('div', { class: 'stack' }, banner('warn', 'The built-in wording of a regional variety is a draft written without a native speaker. Do not record a review until someone has read it.'), name.el, note.el, sure.el, err),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Record the review', kind: 'primary', onClick: (ev) => { if (!sure.input.checked) { err.textContent = 'Confirm that a native speaker has read the wording.'; return; } return busy(ev.currentTarget, async () => { try { await api.post(`${base}/languages/${l.code}/review`, { reviewerName: name.input.value.trim(), ...(note.input.value.trim() ? { note: note.input.value.trim() } : {}), confirmed: true }); dlg.close(); toast({ title: 'Review recorded' }); show(); } catch (e) { err.textContent = e.details?.map((x) => x.message).join(' ') || e.message; } }); } })] });
  }

  // "Try it": what a call would use for a customer who speaks each language
  const tryOut = h('div', { class: 'stack-sm' });
  const trySel = selectField({ label: 'Customer speaks', name: 'try', small: true, value: 'syl', options: r.items.map((i) => ({ value: i.code, label: i.label })), onChange: (v) => drawTry(v) });
  async function drawTry(code) {
    try { const x = await api.get(`${base}/languages/explain?language=${code}`);
      const line = (o) => `${o.language === 'bn' && code !== 'bn' ? 'Bangla' : r.items.find((i) => i.code === o.language)?.label ?? o.language}${o.skipped.length ? ` (${o.skipped.map((s) => `${r.items.find((i) => i.code === s.code)?.label} ${s.why === 'needs_review' ? 'needs a review' : 'is off'}`).join(', ')})` : ''}`;
      mount(tryOut, kvList([['Test calls', line(x.test)], ['Live calls', line(x.live)]]));
    } catch (e) { mount(tryOut, banner('bad', e.message)); }
  }

  mount(box, h('div', { class: 'stack' },
    banner('info', h('strong', null, 'How languages work. '), r.limitations.join(' ')),
    unsigned.length > 0 && banner('warn', h('strong', null, 'Live calls are not using ', unsigned.map((u) => u.label).join(', '), ' yet. '), 'Their wording has not been reviewed by a named person. Test calls use it already.'),
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'Settings'), h('div', { class: 'grid grid-2' }, defaultSel.el, follow.el)),
    h('div', { class: 'lang-grid' }, ...r.items.map(card)),
    h('section', { class: 'card card-pad stack' }, sectionHead('Which language would a call use?', trySel.el), tryOut),
    cov && h('section', { class: 'card card-pad stack' }, sectionHead('Workflow wording in your other languages'),
      cov.languages.length === 0 ? h('p', { class: 'muted' }, 'Turn on another language to see which workflow boxes still have no wording in it.')
        : table(['Workflow', 'Boxes without wording', { label: 'Covered', num: true }], cov.workflows.map((w) => h('tr', null, td(h('a', { href: `#/workflows/edit/${w.workflowId}` }, w.name)), td(w.gaps.length ? w.gaps.slice(0, 4).map((g) => `${g.label} (${g.missing.join(', ')})`).join('; ') + (w.gaps.length > 4 ? ' and more' : '') : 'None'), td(`${w.complete}%`, true))), { empty: 'No workflows yet.' }),
      h('p', { class: 'faint' }, cov.note))));
}
