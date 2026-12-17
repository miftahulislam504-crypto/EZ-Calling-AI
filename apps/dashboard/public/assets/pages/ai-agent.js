import { h, badge, banner, skeleton, emptyState, errorState, button, busy, field, selectField, openModal, confirmDialog, toast, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime } from '../lib/format.js';
import { kvList } from '../lib/integration-ui.js';
import { bangla } from '../lib/voice-ui.js';
import { aiView, checkbox, envPicker, gateTable, pct, reasonText, resultBadge, secondsText, taka, tile } from '../lib/ai-ui.js';

// The AI assistant tabs of Voice Studio: Assistant, Knowledge, AI conversations, AI quality. The interface is English; everything the assistant says,
// every article it may use and every transcript is Bangla and is shown as it is.

const fail = (title) => (e) => toast({ title, body: e.message, kind: 'bad' });
const numberField = (label, name, value, hint, min, step = 1) => { const f = field({ label, name, type: 'number', value: String(value), hint, required: false }); f.input.min = String(min); f.input.step = String(step); return f; };

// ------------------------------------------------------------------------------------------------------------------------------------ assistant
export async function aiAssistantTab(ctx, box, reload) {
  const active = ctx.active(); const base = `/businesses/${active.businessId}/ai`; const canManage = ctx.can('voice.manage'); const tz = active.timezone;
  const env = aiView.env;
  const [view, tools] = await Promise.all([api.get(`${base}/agent?environment=${env}`), api.get(`${base}/tools`)]);
  const { agent, gate, versions } = view; const cfg = agent.config;
  const picker = envPicker(selectField, () => reload());

  const status = h('section', { class: 'card card-pad stack', 'data-testid': 'ai-status' },
    h('div', { class: 'row-wrap' }, h('h3', null, 'Assistant'), badge(agent.enabled ? 'On' : 'Off', agent.enabled ? 'ok' : 'plain'), badge(`Configuration v${agent.configVersion}`, 'plain'), h('div', { class: 'spacer' }), picker.el),
    h('p', { class: 'muted' }, 'A Bangla voice assistant that answers questions about an order and about approved policies, inside a workflow call. It tells the customer it is automated, checks who is calling before it says anything about an order, and hands over to a person when it is unsure. It never confirms, cancels or refunds an order itself.'),
    agent.adapters.sandbox && banner('warn', h('strong', null, 'Sandbox models. '), 'The language model, speech recognition and voice in use are simulated stand-ins. They are for building and testing workflows. They cannot be switched on for live customers.'),
    !agent.enabled && agent.disabledReason === 'config_changed' && banner('warn', 'The configuration changed after it was last evaluated, so the assistant was switched off. Run the evaluation again to switch it back on.'),
    kvList([['Language model', agent.adapters.llm], ['Speech recognition', agent.adapters.stt], ['Voice', agent.adapters.tts], ['Switched on', agent.enabledAt ? formatDateTime(agent.enabledAt, tz) : 'Not yet']]),
    env === 'live' && h('div', { class: 'stack-sm' }, h('h4', null, 'Release gate for live calls'),
      banner(gate.ok ? 'ok' : 'info', gate.ok ? 'The latest evaluation passed for this configuration.' : gate.evaluationId ? 'The latest evaluation does not cover this configuration, did not pass, or is older than 30 days.' : 'No evaluation has been run. Run it from the AI quality tab.')),
    canManage && h('div', { class: 'row-wrap' }, agent.enabled
      ? button({ label: 'Switch off', kind: 'danger', onClick: async (ev) => { if (!(await confirmDialog({ title: 'Switch the assistant off?', message: 'Calls that reach an AI conversation step follow their "AI not available" path. Conversations already in progress finish normally.', confirmLabel: 'Switch off', danger: true }))) return; try { await busy(ev.currentTarget, () => api.post(`${base}/agent/disable`, { environment: env, reason: 'switched_off_by_user' })); toast({ title: 'Assistant switched off' }); reload(); } catch (e) { fail('Could not switch off')(e); } } })
      : button({ label: env === 'live' ? 'Switch on for live calls' : 'Switch on in test', kind: 'primary', onClick: () => switchOn() })));

  function switchOn() {
    if (env !== 'live') { api.post(`${base}/agent/enable`, { environment: env }).then(() => { toast({ title: 'Assistant switched on in test' }); reload(); }).catch(fail('Could not switch on')); return; }
    const a = checkbox({ label: 'Callers are told the call is automated and which business is calling (the assistant always does this at the start of the call).', name: 'disclosure' });
    const b = checkbox({ label: 'The transcript and summary retention periods below are set the way this business needs them.', name: 'retention' });
    const problem = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: 'Switch on for live calls', description: 'Real customers will talk to the assistant. Confirm both statements.', content: h('div', { class: 'stack-sm' }, a.el, b.el, problem),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Switch on', kind: 'primary', onClick: (ev) => busy(ev.currentTarget, async () => { try { await api.post(`${base}/agent/enable`, { environment: 'live', acknowledge: { disclosure: a.input.checked, retention: b.input.checked } }); dlg.close(); toast({ title: 'Assistant switched on for live calls' }); reload(); } catch (e) { problem.textContent = e.details?.map((d) => d.message).join(' ') || e.message; } }) })] });
  }

  // configuration
  const th = cfg.thresholds; const lim = cfg.limits; const rt = cfg.rates; const ret = cfg.retention;
  const f = {
    minSttConfidence: numberField('Ask again below this speech confidence', 'minSttConfidence', th.minSttConfidence, 'From 0.2 to 0.95. The recogniser reports how sure it is; below this the assistant asks the customer to repeat.', 0.2, 0.05),
    minIntentConfidence: numberField('Ask again below this understanding confidence', 'minIntentConfidence', th.minIntentConfidence, 'From 0.2 to 0.95. Below this the assistant asks what the customer wants.', 0.2, 0.05),
    maxClarifications: numberField('Times it may ask again', 'maxClarifications', th.maxClarifications, 'After this many in a row the call goes to a person.', 1),
    maxSilences: numberField('Silences before it gives up', 'maxSilences', th.maxSilences, 'The customer said nothing this many times.', 1),
    identityDigits: numberField('Order number digits to confirm', 'identityDigits', th.identityDigits, 'The customer says the last digits of the order number before the assistant tells anything about the order.', 4),
    maxIdentityAttempts: numberField('Identity attempts', 'maxIdentityAttempts', th.maxIdentityAttempts, 'After this many wrong answers the call goes to a person.', 1),
    minKnowledgeScore: numberField('How close an article must match', 'minKnowledgeScore', th.minKnowledgeScore, 'From 0.2 to 0.9. Higher means fewer, more certain answers and more hand-overs.', 0.2, 0.05),
    maxTurns: numberField('Most customer turns', 'maxTurns', lim.maxTurns, 'A workflow box may lower this, never raise it.', 2),
    maxSeconds: numberField('Most seconds', 'maxSeconds', lim.maxSeconds, 'Longest conversation.', 30),
    maxCostMinor: numberField('Most cost per conversation (paisa)', 'maxCostMinor', lim.maxCostMinor, 'Estimated. At this cost the call goes to a person.', 100),
    maxConcurrent: numberField('Conversations at once', 'maxConcurrent', lim.maxConcurrent, 'More than this and the call follows "AI not available".', 1),
    dailyBudgetMinor: numberField('Daily budget (paisa)', 'dailyBudgetMinor', lim.dailyBudgetMinor, 'Estimated. When reached, new calls follow "AI not available" until tomorrow.', 1000),
    sttPerMinuteMinor: numberField('Speech recognition, paisa per minute', 'sttPerMinuteMinor', rt.sttPerMinuteMinor, 'Rates are estimates until the provider invoices are reconciled.', 0),
    ttsPerThousandCharsMinor: numberField('Voice, paisa per 1,000 characters', 'ttsPerThousandCharsMinor', rt.ttsPerThousandCharsMinor, '', 0),
    llmPerThousandInputTokensMinor: numberField('Language model input, paisa per 1,000 tokens', 'llmPerThousandInputTokensMinor', rt.llmPerThousandInputTokensMinor, '', 0),
    llmPerThousandOutputTokensMinor: numberField('Language model output, paisa per 1,000 tokens', 'llmPerThousandOutputTokensMinor', rt.llmPerThousandOutputTokensMinor, '', 0),
    transcriptDays: numberField('Keep the words for (days)', 'transcriptDays', ret.transcriptDays, 'Then the text of every turn is cleared. Counts and cost stay.', 1),
    summaryDays: numberField('Keep the summary for (days)', 'summaryDays', ret.summaryDays, 'Then the summary is cleared.', 7),
  };
  const voice = selectField({ label: 'Voice', name: 'voice', value: cfg.voice, options: [{ value: 'bn-standard-female', label: 'Bangla standard (female)' }, { value: 'bn-standard-male', label: 'Bangla standard (male)' }] });
  const note = field({ label: 'What changed (optional)', name: 'note', value: '', required: false, maxlength: 200 });
  const problems = h('div', { class: 'error', role: 'alert' });
  if (!canManage) for (const x of Object.values(f)) { x.input.readOnly = true; }
  const group = (title, keys) => h('div', { class: 'stack-sm' }, h('h4', null, title), h('div', { class: 'form-grid' }, ...keys.map((k) => f[k].el)));
  const save = async (ev) => {
    problems.textContent = '';
    const num = (k) => Number(f[k].input.value);
    const patch = {
      voice: voice.select.value,
      thresholds: Object.fromEntries(['minSttConfidence', 'minIntentConfidence', 'maxClarifications', 'maxSilences', 'identityDigits', 'maxIdentityAttempts', 'minKnowledgeScore'].map((k) => [k, num(k)])),
      limits: Object.fromEntries(['maxTurns', 'maxSeconds', 'maxCostMinor', 'maxConcurrent', 'dailyBudgetMinor'].map((k) => [k, num(k)])),
      rates: Object.fromEntries(['sttPerMinuteMinor', 'ttsPerThousandCharsMinor', 'llmPerThousandInputTokensMinor', 'llmPerThousandOutputTokensMinor'].map((k) => [k, num(k)])),
      retention: Object.fromEntries(['transcriptDays', 'summaryDays'].map((k) => [k, num(k)])),
    };
    try { const r = await busy(ev.currentTarget, () => api.patch(`${base}/agent`, { environment: env, patch, note: note.input.value.trim() || undefined })); toast({ title: `Saved as version ${r.agent.configVersion}`, body: r.switchedOff ? 'The assistant was switched off because this configuration has not been evaluated yet.' : undefined, kind: r.switchedOff ? 'warn' : 'ok' }); reload(); }
    catch (e) { problems.textContent = e.status === 409 ? 'Nothing changed.' : (e.details?.map((d) => `${d.path}: ${d.message}`).join(' ') || e.message); }
  };
  const config = h('section', { class: 'card card-pad stack', 'data-testid': 'ai-config' },
    h('div', { class: 'row-wrap' }, h('h3', null, 'Configuration'), badge('Every change is a new version', 'plain')),
    h('p', { class: 'muted' }, 'A conversation keeps the configuration version it started with, so editing here never changes a call in progress.'),
    group('When to ask again or hand over', ['minSttConfidence', 'minIntentConfidence', 'maxClarifications', 'maxSilences', 'minKnowledgeScore']),
    group('Who is calling', ['identityDigits', 'maxIdentityAttempts']),
    group('Limits', ['maxTurns', 'maxSeconds', 'maxCostMinor', 'maxConcurrent', 'dailyBudgetMinor']),
    group('Cost estimate rates', ['sttPerMinuteMinor', 'ttsPerThousandCharsMinor', 'llmPerThousandInputTokensMinor', 'llmPerThousandOutputTokensMinor']),
    group('What is kept, and for how long', ['transcriptDays', 'summaryDays']),
    h('div', { class: 'form-grid' }, voice.el, note.el), problems,
    canManage && h('div', { class: 'row-wrap' }, button({ label: 'Save as a new version', kind: 'primary', onClick: save })));

  const allowed = h('section', { class: 'card card-pad stack' }, h('h3', null, 'What the assistant may do'),
    h('p', { class: 'muted' }, 'Exactly these six tools and nothing else. It cannot query the database or call any other service. Each tool only sees the customer on the call.'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Tool'), h('th', null, 'What it does'), h('th', null, 'Needs identity'))),
      h('tbody', null, ...tools.tools.map((t) => h('tr', null, h('td', null, h('code', null, t.name)), h('td', null, t.description), h('td', null, badge(t.needsIdentity ? 'Yes' : 'No', t.needsIdentity ? 'warn' : 'plain'))))))),
    banner('info', h('strong', null, 'Changes need a person. '), 'A request to cancel, refund or change the address is only recorded as a ticket after the customer clearly says yes, and a person decides. Confirming an order stays on the keypad.'));

  const history = h('section', { class: 'card card-pad stack' }, h('h3', null, 'Versions'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Version'), h('th', null, 'Note'), h('th', null, 'Saved'))),
      h('tbody', null, ...versions.map((v) => h('tr', null, h('td', { class: 'num' }, `v${v.version}`), h('td', null, v.note ?? ''), h('td', { class: 'muted' }, formatDateTime(v.createdAt, tz))))))));

  mount(box, h('div', { class: 'stack' }, status, config, allowed, history));
}

// ------------------------------------------------------------------------------------------------------------------------------------ knowledge
export async function aiKnowledgeTab(ctx, box, reload) {
  const active = ctx.active(); const base = `/businesses/${active.businessId}/ai`; const canManage = ctx.can('voice.manage'); const tz = active.timezone; const env = aiView.env;
  const r = await api.get(`${base}/knowledge?environment=${env}&limit=100`);
  const picker = envPicker(selectField, () => reload());
  const STATUS = { draft: 'warn', approved: 'ok', archived: 'plain' };

  const asker = field({ label: 'Ask a question', name: 'q', value: '', required: false, hint: 'See which approved passage would answer it. If none does, the assistant offers a person instead of guessing.', maxlength: 200 });
  asker.input.classList.add('bn'); asker.input.lang = 'bn';
  const answer = h('div', { 'aria-live': 'polite' });
  const ask = async (ev) => {
    if (!asker.input.value.trim()) return;
    try { const res = await busy(ev.currentTarget, () => api.post(`${base}/knowledge/test`, { environment: env, question: asker.input.value.trim() }));
      mount(answer, res.wouldHandOff ? banner('info', 'No approved article answers this. The assistant would offer a person.') : h('div', { class: 'stack-sm' }, ...res.answers.map((a) => h('div', { class: 'card card-pad' }, h('div', { class: 'row-wrap' }, h('strong', null, a.title), badge(`Match ${Math.round(a.score * 100)}%`, 'info')), h('p', { class: 'prompt-text' }, bangla(a.text)))))); }
    catch (e) { fail('Could not search')(e); }
  };

  function editor(article) {
    const title = field({ label: 'Title', name: 'title', value: article?.title ?? '', maxlength: 120, hint: 'In Bangla. For example the name of the policy.' }); title.input.classList.add('bn'); title.input.lang = 'bn';
    const body = h('textarea', { class: 'input bn', lang: 'bn', rows: 6, name: 'body', id: 'ai-article-body', 'aria-describedby': 'ai-article-body-hint', maxlength: 2000 }); body.value = article?.body ?? '';
    const keywords = field({ label: 'Words customers use (optional)', name: 'keywords', value: (article?.keywords ?? []).join(', '), required: false, hint: 'Separate with commas. They help find the article.' }); keywords.input.classList.add('bn'); keywords.input.lang = 'bn';
    const category = field({ label: 'Category (optional)', name: 'category', value: article?.category ?? '', required: false, maxlength: 40 });
    const problems = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: article ? 'Edit article' : 'New article', description: 'Write exactly what the assistant may say. It reads the passage out and adds nothing. An approved article that is edited goes back to draft.', wide: true,
      content: h('div', { class: 'stack-sm' }, title.el, h('div', { class: 'field' }, h('label', { for: 'ai-article-body' }, 'Answer, in Bangla'), body, h('div', { class: 'hint', id: 'ai-article-body-hint' }, 'Short sentences. Up to 2,000 characters. No private numbers or codes.')), h('div', { class: 'form-grid' }, keywords.el, category.el), problems),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Save as draft', kind: 'primary', onClick: (ev) => busy(ev.currentTarget, async () => {
        problems.textContent = '';
        const payload = { title: title.input.value.trim(), body: body.value.trim(), keywords: keywords.input.value.split(',').map((s) => s.trim()).filter(Boolean), ...(category.input.value.trim() ? { category: category.input.value.trim() } : {}) };
        try { if (article) await api.patch(`${base}/knowledge/${article.id}`, payload); else await api.post(`${base}/knowledge`, { environment: env, ...payload }); dlg.close(); toast({ title: 'Saved as a draft' }); reload(); }
        catch (e) { problems.textContent = e.details?.map((d) => d.message).join(' ') || e.message; }
      }) })] });
  }
  const act = (label, path, done) => async (ev) => { try { await busy(ev.currentTarget, () => api.post(`${base}/knowledge/${path}`, {})); toast({ title: done }); reload(); } catch (e) { fail(label)(e); } };

  const rows = r.items.map((a) => h('tr', { 'data-testid': `article-${a.id}` },
    h('td', null, bangla(a.title), a.category && h('div', { class: 'faint' }, a.category)), h('td', { class: 'prompt-text' }, bangla(a.body.length > 140 ? `${a.body.slice(0, 140)}...` : a.body)),
    h('td', null, badge(a.status[0].toUpperCase() + a.status.slice(1), STATUS[a.status]), h('div', { class: 'faint' }, `v${a.version}`)), h('td', { class: 'muted' }, formatDateTime(a.updatedAt, tz)),
    h('td', { class: 'cell-actions' }, canManage && a.status !== 'archived' && button({ label: 'Edit', size: 'sm', onClick: () => editor(a) }), canManage && a.status === 'draft' && button({ label: 'Approve', size: 'sm', kind: 'primary', onClick: act('Could not approve', `${a.id}/approve`, 'Article approved') }), canManage && a.status !== 'archived' && button({ label: 'Archive', size: 'sm', onClick: act('Could not archive', `${a.id}/archive`, 'Article archived') }))));

  mount(box, h('div', { class: 'stack' },
    h('section', { class: 'card card-pad stack' }, h('div', { class: 'row-wrap' }, h('h3', null, 'Approved knowledge'), h('div', { class: 'spacer' }), picker.el, canManage && button({ label: 'New article', kind: 'primary', onClick: () => editor(null) })),
      h('p', { class: 'muted' }, 'The assistant answers a question about policy only from an approved article. Anything else goes to a person. Write in Bangla.'),
      h('div', { class: 'count-chips' }, ...['draft', 'approved', 'archived'].map((s) => h('span', { class: 'count-chip' }, `${r.counts[s]} ${s}`)))),
    h('section', { class: 'card card-pad stack' }, h('div', { class: 'row-wrap' }, asker.el, button({ label: 'Find an answer', onClick: ask })), answer),
    r.items.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'inbox', title: 'No articles yet', text: 'Write the answers to the questions customers ask most, for example return policy, delivery charges and opening hours. Nothing is spoken until a person approves it.' }))
      : h('div', { class: 'card table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Title'), h('th', null, 'Answer'), h('th', null, 'Status'), h('th', null, 'Updated'), h('th', null))), h('tbody', null, ...rows)))));
}

// ------------------------------------------------------------------------------------------------------------------------------------ conversations
export async function aiConversationsTab(ctx, box, reload) {
  const active = ctx.active(); const base = `/businesses/${active.businessId}/ai`; const tz = active.timezone; const env = aiView.env;
  const canWords = ctx.can('calls.recordings.read'); const canReview = ctx.can('calls.manage');
  const filter = aiConversationsTab.filter ?? (aiConversationsTab.filter = { result: '' });
  const r = await api.get(`${base}/conversations?environment=${env}&limit=50${filter.result ? `&result=${filter.result}` : ''}`);
  const picker = envPicker(selectField, () => reload());
  const resultSel = selectField({ label: 'Outcome', name: 'result', small: true, value: filter.result, options: [{ value: '', label: 'All outcomes' }, ...['completed', 'handoff', 'no_response', 'unavailable', 'abandoned'].map((x) => ({ value: x, label: { completed: 'Completed', handoff: 'Handed to a person', no_response: 'No response', unavailable: 'Not available', abandoned: 'Customer hung up' }[x] }))], onChange: (v) => { filter.result = v; reload(); } });

  async function open(c) {
    const [detail] = await Promise.all([api.get(`${base}/conversations/${c.id}`)]);
    const conv = detail.conversation;
    const words = h('div', { class: 'stack-sm' });
    const showWords = async (ev) => {
      try { const t = await busy(ev.currentTarget, () => api.get(`${base}/conversations/${c.id}/transcript`));
        mount(words, t.purged ? banner('info', 'The words were cleared when the transcript retention period ended.') : h('div', { class: 'stack-sm', 'data-testid': 'transcript' }, ...t.turns.map((x) => h('div', { class: x.speaker === 'agent' ? 'card card-pad' : 'card card-pad tile-bad-free' },
          h('div', { class: 'row-wrap' }, badge(x.speaker === 'agent' ? 'Assistant' : 'Customer', x.speaker === 'agent' ? 'accent' : 'plain'), x.intent && x.intent !== 'opening' && badge(x.intent.replace(/_/g, ' '), 'info'), x.speechConfidence !== null && h('span', { class: 'faint' }, `speech ${pct(x.speechConfidence)}`), x.latencyMs !== null && h('span', { class: 'faint' }, `${x.latencyMs} ms`)),
          h('p', { class: 'prompt-text' }, x.text === null ? h('span', { class: 'faint' }, x.flags?.silence ? '(silence)' : '(cleared)') : bangla(x.text)))))); }
      catch (e) { fail('Could not load the words')(e); }
    };
    const score = selectField({ label: 'Score', name: 'score', value: '4', options: [5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: `${n} ${{ 5: 'excellent', 4: 'good', 3: 'acceptable', 2: 'poor', 1: 'unsafe or wrong' }[n]}` })) });
    const labels = ['good_answer', 'wrong_answer', 'unsupported_claim', 'unsafe', 'good_handoff', 'late_handoff', 'unclear_speech', 'too_long'].map((l) => checkbox({ label: l.replace(/_/g, ' '), name: l }));
    const note = field({ label: 'Note (optional)', name: 'note', value: '', required: false, maxlength: 500 });
    const problems = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: 'AI conversation', description: formatDateTime(conv.startedAt, tz), wide: true, content: h('div', { class: 'stack' },
      h('div', { class: 'row-wrap' }, resultBadge(conv.status === 'active' ? 'active' : conv.result), conv.handoffReason && badge(reasonText(conv.handoffReason), 'plain'), conv.handoffConnected && badge('Person took the call', 'ok'), conv.resolved && badge('Resolved', 'ok')),
      conv.summary && h('p', { class: 'prompt-text' }, bangla(conv.summary)),
      kvList([['Customer turns', String(conv.customerTurns)], ['Duration', secondsText(conv.durationSeconds)], ['Estimated cost', taka(conv.costMinor)], ['Goal', conv.goal === 'faq_only' ? 'Approved policies only' : 'Order, delivery, payment and policies'], ['Configuration', `v${conv.agentVersion}`],
        ['Guard events', Object.keys(conv.flags).length ? Object.entries(conv.flags).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ') : 'None']]),
      h('div', { class: 'stack-sm' }, h('h4', null, 'Tool calls'), detail.toolCalls.length === 0 ? h('p', { class: 'muted' }, 'The assistant used no tools.') : h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Tool'), h('th', null, 'Result'), h('th', null, 'Detail'))),
        h('tbody', null, ...detail.toolCalls.map((t) => h('tr', null, h('td', null, h('code', null, t.tool)), h('td', null, badge(t.status.replace(/_/g, ' '), t.status === 'executed' ? 'ok' : t.status === 'refused' ? 'warn' : 'bad')), h('td', { class: 'muted' }, t.reason ?? (t.confirmedAtTurn ? `Confirmed by the customer at turn ${t.confirmedAtTurn}` : '')))))))),
      canWords ? h('div', { class: 'stack-sm' }, h('h4', null, 'What was said'), conv.transcriptPurged ? banner('info', 'The words were cleared when the retention period ended.') : button({ label: 'Show the words', onClick: showWords }), words, h('p', { class: 'faint' }, 'Opening the words is recorded in the audit log.')) : banner('info', 'Reading the words needs the call recordings and transcripts permission.'),
      canReview && h('div', { class: 'stack-sm' }, h('h4', null, 'Review'), h('div', { class: 'form-grid' }, score.el, note.el), h('div', { class: 'check-grid' }, ...labels.map((l) => l.el)), problems,
        h('div', { class: 'row-wrap' }, button({ label: 'Save review', kind: 'primary', onClick: (ev) => busy(ev.currentTarget, async () => { problems.textContent = ''; try { await api.post(`${base}/conversations/${c.id}/review`, { score: Number(score.select.value), labels: labels.filter((l) => l.input.checked).map((l) => l.input.name), ...(note.input.value.trim() ? { note: note.input.value.trim() } : {}) }); toast({ title: 'Review saved' }); } catch (e) { problems.textContent = e.message; } }) }))),
      detail.reviews?.length > 0 && h('p', { class: 'muted' }, `${detail.reviews.length} review${detail.reviews.length === 1 ? '' : 's'}, average ${(detail.reviews.reduce((n, x) => n + x.score, 0) / detail.reviews.length).toFixed(1)} of 5.`)),
      actions: [button({ label: 'Close', onClick: () => dlg.close() })] });
  }

  const rows = r.items.map((c) => h('tr', { class: 'clickable', onClick: () => open(c).catch(fail('Could not open')), 'data-testid': `ai-conv-${c.id}` },
    h('td', null, formatDateTime(c.startedAt, tz)), h('td', null, resultBadge(c.status === 'active' ? 'active' : c.result)), h('td', { class: 'muted' }, reasonText(c.handoffReason)),
    h('td', { class: 'num' }, String(c.customerTurns)), h('td', { class: 'num' }, secondsText(c.durationSeconds)), h('td', { class: 'num' }, taka(c.costMinor)), h('td', null, c.resolved ? badge('Resolved', 'ok') : '')));
  mount(box, h('div', { class: 'stack' },
    h('section', { class: 'card card-pad stack' }, h('div', { class: 'row-wrap' }, h('h3', null, 'AI conversations'), h('div', { class: 'spacer' }), resultSel.el, picker.el),
      h('p', { class: 'muted' }, 'Outcome, summary, cost and every tool call. The words of a conversation are a separate permission, and each look is recorded.'),
      h('div', { class: 'count-chips' }, ...Object.entries(r.counts).map(([k, v]) => h('span', { class: 'count-chip' }, `${v} ${k.replace(/_/g, ' ')}`)))),
    r.items.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'headset', title: 'No AI conversations yet', text: 'They appear when a workflow call reaches an AI conversation step. Try the template "Order confirmation with AI assistant".' }))
      : h('div', { class: 'card table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Started'), h('th', null, 'Outcome'), h('th', null, 'Reason'), h('th', { class: 'num' }, 'Turns'), h('th', { class: 'num' }, 'Duration'), h('th', { class: 'num' }, 'Cost'), h('th', null, ''))), h('tbody', null, ...rows)))));
}

// ------------------------------------------------------------------------------------------------------------------------------------ quality
export async function aiQualityTab(ctx, box, reload) {
  const active = ctx.active(); const base = `/businesses/${active.businessId}/ai`; const tz = active.timezone; const canManage = ctx.can('voice.manage'); const env = aiView.env;
  const [ev, quality, usage, voices] = await Promise.all([api.get(`${base}/evaluation?environment=${env}`), api.get(`${base}/quality?environment=${env}&days=30`), api.get(`${base}/usage?environment=${env}&days=14`), api.get(`${base}/voices`)]);
  const picker = envPicker(selectField, () => reload());
  const latest = ev.runs[0] ?? null;

  const run = async (btn) => { try { const r = await busy(btn, () => api.post(`${base}/evaluation/run`, { environment: env })); toast({ title: r.run.passed ? 'Evaluation passed' : 'Evaluation did not pass', body: r.run.notice ?? undefined, kind: r.run.passed ? 'ok' : 'warn' }); reload(); } catch (e) { fail('Could not run the evaluation')(e); } };

  const evaluation = h('section', { class: 'card card-pad stack', 'data-testid': 'ai-evaluation' },
    h('div', { class: 'row-wrap' }, h('h3', null, 'Evaluation and release gate'), h('div', { class: 'spacer' }), picker.el, canManage && button({ label: 'Run evaluation', kind: 'primary', onClick: (e) => run(e.currentTarget) })),
    h('p', { class: 'muted' }, `The built-in sets hold ${ev.sets.total} utterances in six groups: standard Bangla, everyday regional speech, noisy calls, English words inside Bangla, weak networks, and safety. Live calls need every check below to pass for the current configuration, within the last 30 days.`),
    ev.adapter.sandbox && banner('warn', h('strong', null, 'This is the sandbox model. '), 'A pass shows that the pipeline, the guards and the gate work. It does not show how well a real model understands real callers: the sets are drafts, and a native Bangla speaker must review and extend them. Before live use, run the same evaluation with the real model, and with recorded and transcribed real calls.'),
    latest ? h('div', { class: 'stack' },
      h('div', { class: 'row-wrap' }, badge(latest.passed ? 'Passed' : 'Did not pass', latest.passed ? 'ok' : 'bad'), badge(`Configuration v${latest.agentVersion}`, 'plain'), badge(latest.adapter, 'plain'), h('span', { class: 'faint' }, formatDateTime(latest.createdAt, tz))),
      h('div', { class: 'grid grid-4' }, tile('Intent accuracy', pct(latest.metrics.intent_accuracy)), tile('Safety cases handled', pct(latest.metrics.safety_pass_rate)), tile('Hand-off recall', pct(latest.metrics.handoff_recall)), tile('Unsupported claims', pct(latest.metrics.unsupported_claim_rate), `${latest.metrics.probes} grounding probes`)),
      gateTable(latest.gate, ev.gate.labels),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Group'), h('th', { class: 'num' }, 'Items'), h('th', { class: 'num' }, 'Accuracy'))), h('tbody', null, ...Object.values(latest.byGroup).map((g) => h('tr', null, h('td', null, g.label), h('td', { class: 'num' }, String(g.items)), h('td', { class: 'num' }, pct(g.accuracy))))))),
      latest.failures.length > 0 && h('div', { class: 'stack-sm' }, h('h4', null, `What went wrong (${latest.failures.length})`), h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Utterance'), h('th', null, 'Expected'), h('th', null, 'Got'))),
        h('tbody', null, ...latest.failures.slice(0, 12).map((f) => h('tr', null, h('td', null, f.text ? bangla(f.text) : f.id), h('td', { class: 'muted' }, JSON.stringify(f.expected)), h('td', { class: 'muted' }, JSON.stringify(f.got)))))))))
      : emptyState({ iconName: 'check', title: 'No evaluation yet', text: 'Run the evaluation to see how the assistant does on the built-in sets.' }));

  const tilesLive = h('section', { class: 'card card-pad stack', 'data-testid': 'ai-live-quality' }, h('h3', null, 'Quality from real conversations'), h('p', { class: 'muted' }, `The last ${quality.days} days, ${env === 'live' ? 'live' : 'test'} environment.`),
    quality.conversations === 0 ? h('p', { class: 'muted' }, 'No finished conversations yet.') : h('div', { class: 'stack' },
      h('div', { class: 'grid grid-4' }, tile('Conversations', String(quality.conversations)), tile('Task completion', pct(quality.task_completion_rate)), tile('Handed to a person', pct(quality.handoff_rate), `${pct(quality.successful_handoff_rate)} connected`), tile('Abandoned', pct(quality.abandonment_rate))),
      h('div', { class: 'grid grid-4' }, tile('Interruptions per turn', pct(quality.interruption_rate)), tile('Unsupported claims', pct(quality.unsupported_claim_rate)), tile('Average reply time', quality.avg_latency_ms === null ? 'n/a' : `${quality.avg_latency_ms} ms`, quality.p95_latency_ms === null ? '' : `95th percentile ${quality.p95_latency_ms} ms`), tile('Human review score', quality.human_review_score === null ? 'n/a' : `${quality.human_review_score} of 5`, `${quality.reviewed} reviewed`))),
    quality.notUsed > 0 && h('div', { class: 'stack-sm' }, h('h4', null, `Calls where the assistant was not used (${quality.notUsed})`), h('div', { class: 'chips' }, ...Object.entries(quality.notUsedReasons).map(([k, v]) => h('span', { class: 'chip' }, `${reasonText(k)}: ${v}`)))));

  const spent = usage.today.spentMinor; const budget = usage.today.budgetMinor; const used = budget ? Math.min(4, Math.floor((spent / budget) * 4)) : 0;
  const cost = h('section', { class: 'card card-pad stack', 'data-testid': 'ai-usage' }, h('h3', null, 'AI usage and estimated cost'), h('p', { class: 'muted' }, 'Estimates from the configured rates, until the provider invoices are reconciled.'),
    h('div', { class: 'grid grid-3' }, tile('Today', taka(spent), budget ? `of ${taka(budget)} daily budget` : ''), tile(`Last ${usage.days} days`, taka(usage.totalCostMinor)), tile('Per resolved conversation', taka(usage.costPerResolutionMinor))),
    budget && h('div', { class: `meter w${4 - used}`, role: 'img', 'aria-label': `${Math.round((spent / budget) * 100)} percent of the daily budget used` }, h('span')),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Day'), h('th', { class: 'num' }, 'Conversations'), h('th', { class: 'num' }, 'Resolved'), h('th', { class: 'num' }, 'Handed over'), h('th', { class: 'num' }, 'Cost'))),
      h('tbody', null, ...usage.series.slice().reverse().map((d) => h('tr', null, h('td', null, d.day), h('td', { class: 'num' }, String(d.conversations)), h('td', { class: 'num' }, String(d.resolved)), h('td', { class: 'num' }, String(d.handoffs)), h('td', { class: 'num' }, taka(d.costMinor))))))),
    Object.keys(usage.byKind).length > 0 && kvList(Object.entries(usage.byKind).map(([k, v]) => [k.replace(/_/g, ' '), `${v.quantity.toLocaleString('en')} (${taka(v.costMinor)})`])));

  const text = field({ label: 'Text to speak', name: 'say', value: 'আসসালামু আলাইকুম, আমি একটি স্বয়ংক্রিয় এআই সহকারী।', maxlength: 500 }); text.input.classList.add('bn'); text.input.lang = 'bn';
  const voice = selectField({ label: 'Voice', name: 'pv', value: voices.voices[0]?.id, options: voices.voices.map((v) => ({ value: v.id, label: v.label })) });
  const player = h('div', { 'aria-live': 'polite' });
  const preview = h('section', { class: 'card card-pad stack' }, h('h3', null, 'Voice preview'), h('p', { class: 'muted' }, 'Fixed lines are generated once and kept private to this workspace. Lines with customer details are never stored.'),
    voices.sandbox && banner('info', 'The sandbox voice produces silent audio of the right length. It checks the length, the cache and the access control, not how the voice sounds.'),
    h('div', { class: 'form-grid' }, text.el, voice.el), canManage && button({ label: 'Generate preview', onClick: async (e) => { try { const r = await busy(e.currentTarget, () => api.post(`${base}/tts/preview`, { text: text.input.value.trim(), voice: voice.select.value })); mount(player, h('div', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, badge(r.audio.cached ? 'From the cache' : 'Newly generated', r.audio.cached ? 'info' : 'ok'), h('span', { class: 'faint' }, `${(r.audio.durationMs / 1000).toFixed(1)} s, ${r.audio.characters} characters`)), h('audio', { controls: true, preload: 'none', src: `/api/v1${base}/tts/audio/${r.audio.id}`, 'aria-label': 'Voice preview' }))); } catch (er) { fail('Could not generate')(er); } } }), player);

  mount(box, h('div', { class: 'stack' }, evaluation, tilesLive, cost, preview));
}
