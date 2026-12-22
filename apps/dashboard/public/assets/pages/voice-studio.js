import { h, icon, badge, banner, pageHead, skeleton, emptyState, errorState, button, busy, field, selectField, openModal, confirmDialog, toast, tabs, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime } from '../lib/format.js';
import { checkbox, kvList } from '../lib/integration-ui.js';
import { bangla } from '../lib/voice-ui.js';
import { languagesTab } from './languages.js';
import { speech } from '../lib/market-ui.js';
import { aiAssistantTab, aiConversationsTab, aiKnowledgeTab, aiQualityTab } from './ai-agent.js';

const LEVEL_KIND = { ok: 'ok', warn: 'warn', fail: 'bad' };

export async function voiceStudioPage(ctx, el, initialTab) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const tz = active.timezone;
  const canManage = ctx.can('voice.manage');
  const TAB_IDS = ['prompts', 'recordings', 'pronunciation', 'languages', 'assistant', 'knowledge', 'ai-conversations', 'ai-quality'];
  const state = { tab: TAB_IDS.includes(initialTab) ? initialTab : 'prompts', language: 'bn' };
  const body = h('div'); const tabHolder = h('div');
  const items = [{ id: 'prompts', label: 'Prompts' }, { id: 'recordings', label: 'Recordings' }, { id: 'pronunciation', label: 'Pronunciation' }, { id: 'languages', label: 'Languages' }, { id: 'assistant', label: 'AI assistant' }, { id: 'knowledge', label: 'Knowledge' }, { id: 'ai-conversations', label: 'AI conversations' }, { id: 'ai-quality', label: 'AI quality' }];
  const drawTabs = () => mount(tabHolder, tabs(items, state.tab, (id) => { state.tab = id; show(); }));
  drawTabs();
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Voice Studio', description: 'The Bangla prompts customers hear, and the AI assistant that can answer their questions during a call. Prompts and assistant settings are versioned: a call keeps the versions it started with, so editing never changes a call in progress.' }), tabHolder, body));
  const fail = (title) => (e) => toast({ title, body: e.message, kind: 'bad' });
  const renderers = {
    prompts: promptsTab, recordings: recordingsTab, pronunciation: pronunciationTab,
    // Phase 8 part 4: regional language support
    languages: (box) => languagesTab(ctx, box, show, (code) => { state.language = code; state.tab = 'prompts'; drawTabs(); show(); }),
    // Phase 6: the AI assistant. Its tabs redraw themselves when the environment or the data changes.
    assistant: (box) => aiAssistantTab(ctx, box, show), knowledge: (box) => aiKnowledgeTab(ctx, box, show), 'ai-conversations': (box) => aiConversationsTab(ctx, box, show), 'ai-quality': (box) => aiQualityTab(ctx, box, show),
  };
  async function show() { mount(body, h('div', { class: 'card card-pad' }, skeleton(4))); try { await renderers[state.tab](body); } catch (e) { mount(body, errorState(e, show)); } }

  // ---------------------------------------------------------------- prompts
  async function promptsTab(box) {
    const langs = (await api.get(`${base}/languages`).catch(() => ({ items: [] }))).items.filter((l) => l.enabled);
    if (langs.length && !langs.some((l) => l.code === state.language)) state.language = 'bn';
    const lang = state.language; const langName = langs.find((l) => l.code === lang)?.label ?? 'Bangla';
    const [lib, audio] = await Promise.all([api.get(`${base}/voice/prompts?language=${lang}`), api.get(`${base}/voice/audio`)]);
    const unreviewed = lib.items.some((i) => i.published.note?.includes('native speaker'));
    const picker = langs.length > 1 ? selectField({ label: 'Language', name: 'prompt-language', small: true, value: lang, options: langs.map((l) => ({ value: l.code, label: l.label })), onChange: (v) => { state.language = v; show(); } }).el : null;
    const card = (slot) => {
      const p = slot.published; const drafts = slot.versions.filter((v) => v.status === 'draft');
      return h('section', { class: 'card', 'data-testid': `prompt-${slot.key}` },
        h('div', { class: 'card-head' }, h('div', { class: 'row-wrap' }, h('h3', null, slot.label), badge(slot.code, 'plain'), badge(`Version ${p.version}`, 'ok'), p.mode === 'audio' ? badge('Recording', 'info') : badge('Spoken by text-to-speech', 'plain'), drafts.length > 0 && badge(`${drafts.length} draft${drafts.length === 1 ? '' : 's'}`, 'warn')),
          h('div', { class: 'row-wrap' }, button({ label: 'History', size: 'sm', onClick: () => history(slot) }), canManage && button({ label: 'New version', size: 'sm', kind: 'primary', onClick: () => editor(slot) }))),
        h('div', { class: 'card-body stack-sm' }, h('p', { class: 'prompt-text' }, speech(p.text, lang)),
          slot.variables.length > 0 ? h('div', { class: 'chips' }, ...slot.variables.map((v) => h('span', { class: 'chip' }, `{${v}}`))) : h('div', { class: 'faint' }, 'No variables. This prompt may be a recording.')));
    };
    mount(box, h('div', { class: 'stack' },
      picker && h('div', { class: 'row-wrap' }, picker, h('span', { class: 'faint' }, `Prompts customers hear when their language is ${langName}.`)),
      unreviewed && banner('warn', h('strong', null, 'Review the wording. '), lang === 'bn' ? 'The built-in Bangla prompts come from the prompt pack and must be checked by a native Bangla speaker before real customers hear them. Publish your own version of each prompt once reviewed.' : `The built-in ${langName} wording is a draft written without a native speaker. Have it read by one, then record the review on the Languages tab. Publishing a new prompt withdraws an earlier review.`),
      ...lib.items.map(card)));
    const recordings = audio.items;

    function history(slot) {
      const rows = slot.versions.map((v) => h('tr', null, h('td', { class: 'num' }, `v${v.version}`), h('td', null, badge(v.status[0].toUpperCase() + v.status.slice(1), v.status === 'published' ? 'ok' : v.status === 'draft' ? 'warn' : 'plain'), v.mode === 'audio' && ' ', v.mode === 'audio' && badge('Recording', 'info')),
        h('td', null, speech(v.text, lang), v.note && h('div', { class: 'faint' }, v.note)), h('td', { class: 'muted' }, formatDateTime(v.publishedAt ?? v.createdAt, tz)),
        h('td', { class: 'cell-actions' }, v.status === 'draft' && canManage && button({ label: 'Publish', size: 'sm', kind: 'primary', onClick: async (ev) => { await busy(ev.currentTarget, () => api.post(`${base}/voice/prompts/${v.id}/publish`, {})).then(() => { dialog.close(); toast({ title: 'Published', body: 'New calls use this version. Calls already in progress keep theirs.' }); show(); }).catch(fail('Could not publish')); } }))));
      const dialog = openModal({ title: `${slot.label} (${slot.code})`, description: 'All versions of this prompt, newest first.', wide: true, content: h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Version'), h('th', null, 'Status'), h('th', null, 'Wording'), h('th', null, 'Date'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))), h('tbody', null, ...rows))), actions: [button({ label: 'Close', onClick: () => dialog.close() })] });
    }

    function editor(slot) {
      const text = h('textarea', { class: lang === 'en' ? 'input' : 'input bn', lang: lang === 'en' ? 'en' : 'bn', rows: 4, name: 'text', 'aria-label': 'Prompt wording' }); text.value = slot.published.text;
      const mode = selectField({ label: 'How it is played', name: 'mode', value: 'tts', options: [{ value: 'tts', label: 'Spoken by text-to-speech' }, ...(slot.staticAudioAllowed ? [{ value: 'audio', label: 'Play a recording' }] : [])], hint: slot.staticAudioAllowed ? 'A recording must match the wording above, which stays as the text fallback.' : 'This prompt carries order details, so it is always spoken by text-to-speech.' });
      const rec = selectField({ label: 'Recording', name: 'audio', value: recordings[0]?.id ?? '', options: recordings.length ? recordings.map((r) => ({ value: r.id, label: `${r.name} (${(r.durationMs / 1000).toFixed(1)} s)` })) : [{ value: '', label: 'Upload a recording first' }] });
      const note = field({ label: 'Note (optional)', name: 'note', value: '', required: false, hint: 'What changed, for the history.' });
      const preview = h('div', { class: 'prompt-preview', 'aria-live': 'polite' }); const problems = h('div', { class: 'error', role: 'alert' });
      const chips = h('div', { class: 'chips' }, ...slot.variables.map((v) => h('button', { class: 'chip chip-btn', type: 'button', onClick: () => { const s = text.selectionStart; text.setRangeText(`{${v}}`, s, text.selectionEnd, 'end'); text.focus(); refresh(); } }, `{${v}}`)));
      let timer; const refresh = () => { clearTimeout(timer); timer = setTimeout(async () => {
        try { const r = await api.post(`${base}/voice/preview`, { slot: slot.key, language: lang, text: text.value || ' ' }); mount(preview, h('div', { class: 'faint' }, 'As spoken, with sample values'), h('div', null, speech(r.text, lang))); problems.textContent = r.problems.join(' '); } catch (e) { problems.textContent = e.message; }
      }, 250); };
      text.addEventListener('input', refresh); refresh();
      const syncMode = () => { rec.el.classList.toggle('hidden', mode.select.value !== 'audio'); }; mode.select.addEventListener('change', syncMode); syncMode();
      async function save(publish, btn) {
        problems.textContent = '';
        try {
          await busy(btn, async () => {
            const r = await api.post(`${base}/voice/prompts`, { slot: slot.key, language: lang, text: text.value.trim(), mode: mode.select.value, ...(mode.select.value === 'audio' ? { audioAssetId: rec.select.value } : {}), ...(note.input.value.trim() ? { note: note.input.value.trim() } : {}) });
            if (publish) await api.post(`${base}/voice/prompts/${r.prompt.id}/publish`, {});
          });
          dialog.close(); toast({ title: publish ? 'New version published' : 'Draft saved' }); show();
        } catch (e) { const d = e.details?.map((x) => x.message).join(' '); problems.textContent = d || e.message; }
      }
      const draft = button({ label: 'Save as draft', onClick: (ev) => save(false, ev.currentTarget) });
      const pub = button({ label: 'Save and publish', kind: 'primary', onClick: (ev) => save(true, ev.currentTarget) });
      const content = h('div', { class: 'stack' }, h('div', { class: 'field' }, h('label', null, `Wording (${langName})`), text, slot.variables.length > 0 && h('div', { class: 'hint' }, 'Click a variable to insert it:'), chips), mode.el, rec.el, note.el, preview, problems);
      const dialog = openModal({ title: `New version of ${slot.label}`, description: `${slot.code}. Version ${slot.published.version + 1}. A draft is not used until it is published.`, content, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), draft, pub], wide: true });
    }
  }

  // ---------------------------------------------------------------- recordings
  async function recordingsTab(box) {
    const r = await api.get(`${base}/voice/audio`);
    const file = h('input', { type: 'file', accept: '.wav,.mp3,audio/wav,audio/mpeg', class: 'sr-only', id: 'audio-file', 'data-testid': 'audio-file' });
    const pick = button({ label: 'Upload a recording', iconName: 'plus', kind: 'primary', onClick: () => file.click() });
    file.addEventListener('change', async () => {
      const f = file.files[0]; if (!f) return;
      if (f.size > r.limits.maxBytes) { toast({ title: 'File too large', body: `The limit is ${Math.round(r.limits.maxBytes / 1000)} KB.`, kind: 'bad' }); return; }
      const type = f.type || (f.name.toLowerCase().endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav');
      const data = await new Promise((resolve, reject) => { const rd = new FileReader(); rd.onload = () => resolve(String(rd.result).split(',')[1]); rd.onerror = reject; rd.readAsDataURL(f); });
      await busy(pick, () => api.post(`${base}/voice/audio`, { name: f.name.replace(/\.[^.]+$/, '').slice(0, 80), contentType: type, data })).then(() => { toast({ title: 'Recording uploaded' }); show(); }).catch((e) => toast({ title: 'Upload refused', body: e.details?.map((d) => d.message).join(' ') ?? e.message, kind: 'bad' }));
      file.value = '';
    });
    const row = (a) => h('tr', null,
      h('td', null, h('strong', null, a.name), h('div', { class: 'faint' }, `${a.contentType === 'audio/wav' ? 'WAV' : 'MP3'}, ${(a.durationMs / 1000).toFixed(1)} s, ${a.sampleRate} Hz, ${a.channels === 1 ? 'mono' : 'stereo'}`)),
      h('td', null, h('div', { class: 'stack-sm' }, ...a.checks.map((c) => h('div', { class: 'row-wrap' }, badge(c.level === 'ok' ? 'OK' : c.level === 'warn' ? 'Check' : 'Problem', LEVEL_KIND[c.level]), h('span', { class: 'muted' }, c.message))))),
      h('td', null, h('audio', { controls: true, preload: 'none', src: `/api/v1${base}/voice/audio/${a.id}/content`, 'aria-label': `Play ${a.name}` })),
      h('td', { class: 'cell-actions' }, canManage && button({ label: 'Delete', size: 'sm', kind: 'danger', onClick: async () => { if (!(await confirmDialog({ title: 'Delete this recording?', message: 'It cannot be deleted while a prompt version uses it.', confirmLabel: 'Delete', danger: true }))) return; await api.del(`${base}/voice/audio/${a.id}`).then(() => { toast({ title: 'Recording deleted' }); show(); }).catch(fail('Could not delete')); } })));
    mount(box, h('div', { class: 'stack' },
      banner('info', 'Recordings are for prompts without order details: the menu, confirmation, goodbye and similar. Use 8 kHz or 16 kHz mono WAV, up to 30 seconds, with half a second of silence at the end. Recordings are never public: providers fetch them through short-lived signed links.'),
      h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('span', { class: 'muted' }, `${r.items.length} recording${r.items.length === 1 ? '' : 's'}`), h('span', { class: 'spacer' }), canManage && pick, file),
        r.items.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table', 'data-testid': 'recordings-table' }, h('thead', null, h('tr', null, h('th', null, 'Recording'), h('th', null, 'Quality checks'), h('th', null, 'Play'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))), h('tbody', null, ...r.items.map(row)))) : emptyState({ iconName: 'mic', title: 'No recordings yet', text: 'Prompts are spoken by text-to-speech until you upload and publish a recording.' }))));
  }

  // ---------------------------------------------------------------- pronunciation
  async function pronunciationTab(box) {
    const r = await api.get(`${base}/voice/pronunciations`);
    const term = field({ label: 'Word or name as written', name: 'term', value: '', placeholder: 'Acme Store' });
    const spoken = field({ label: 'How it should be spoken (Bangla spelling)', name: 'spoken', value: '', placeholder: 'অ্যাকমি স্টোর' });
    spoken.input.setAttribute('lang', 'bn');
    const add = button({ label: 'Add entry', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'form-grid', onSubmit: async (e) => { e.preventDefault(); await busy(add, () => api.post(`${base}/voice/pronunciations`, { term: term.input.value.trim(), spoken: spoken.input.value.trim() })).then(() => { toast({ title: 'Saved' }); show(); }).catch((ex) => { term.setError(ex.fieldErrors?.().term ?? ''); spoken.setError(ex.fieldErrors?.().spoken ?? (ex.fieldErrors?.().term ? '' : ex.message)); }); } }, term.el, spoken.el);
    const row = (p) => h('tr', null, h('td', null, h('code', null, p.term)), h('td', null, bangla(p.spoken)), h('td', { class: 'cell-actions' }, canManage && button({ label: 'Remove', size: 'sm', kind: 'danger', onClick: async () => { await api.del(`${base}/voice/pronunciations/${p.id}`).then(() => { toast({ title: 'Removed' }); show(); }).catch(fail('Could not remove')); } })));
    mount(box, h('div', { class: 'stack' },
      banner('info', 'Text-to-speech can mispronounce brand names and English words. Each entry replaces a word in every prompt, ignoring capital letters, before the text is sent to the voice. Longer entries are applied first.'),
      canManage && h('div', { class: 'card card-pad stack' }, form, h('div', null, add)),
      h('div', { class: 'card' }, r.items.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Written as'), h('th', null, 'Spoken as'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))), h('tbody', null, ...r.items.map(row)))) : emptyState({ iconName: 'mic', title: 'No entries', text: 'Add an entry when a name sounds wrong in a test call.' }))));
  }

  await show();
}
void kvList; void icon; void checkbox;
