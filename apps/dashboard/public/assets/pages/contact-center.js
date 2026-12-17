import { h, mount, banner, badge, button, busy, emptyState, field, openModal, selectField, skeleton, toast, avatar } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { checkbox } from '../lib/integration-ui.js';
import { formatDateTime, timeAgo } from '../lib/format.js';
import { agentStateBadge, clock } from '../lib/ops-ui.js';

// The advanced contact center (Phase 8): supervisor wall, skills, queue and settings, dispositions, quality review, and the agent's own workbench.

const scoreKind = (n) => (n === null || n === undefined ? 'plain' : n >= 85 ? 'ok' : n >= 65 ? 'warn' : 'bad');
const tile = (label, value, note, tone) => h('div', { class: `card tile${tone ? ` tile-${tone}` : ''}` }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));
const minutes = (s) => (s === null || s === undefined ? '-' : s < 60 ? `${s} s` : `${Math.round(s / 60)} min`);
const percent = (n) => (n === null || n === undefined ? '-' : `${n}%`);
const failToast = (title) => (e) => toast({ title, body: e.details?.map((d) => d.message).join(' ') || e.message, kind: 'bad' });
const th = (...labels) => h('thead', null, h('tr', null, ...labels.map((l) => h('th', null, l))));
const tableOf = (head, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, th(...head), h('tbody', null, ...rows)));
const SKILL_MODE_LABEL = { off: 'Ignore skills', prefer: 'Prefer agents with the skills', require: 'Only agents with the skills' };
const CATEGORY_LABEL = { resolved: 'Resolved', follow_up: 'Follow-up needed', callback: 'Callback promised', escalate: 'Escalated', no_contact: 'No contact', other: 'Other' };
const CATEGORY_KIND = { resolved: 'ok', follow_up: 'warn', callback: 'info', escalate: 'bad', no_contact: 'plain', other: 'plain' };
const POP_LABEL = { customer: 'Customer', order: 'Order', history: 'Earlier calls and notes', tickets: 'Open tickets', ai_summary: 'AI assistant summary' };

/** The tabs a person can see, in order. */
export function contactCenterTabs(ctx) {
  return [
    ctx.can('contactcenter.read') && { id: 'wall', label: 'Live wall' },
    ctx.can('contactcenter.read') && { id: 'skills', label: 'Skills' },
    ctx.can('contactcenter.read') && { id: 'queue', label: 'Queue and settings' },
    ctx.can('contactcenter.read') && { id: 'dispositions', label: 'Dispositions' },
    ctx.can('quality.review') && { id: 'quality', label: 'Quality' },
  ].filter(Boolean);
}

export function contactCenterRenderers(ctx, { base, tz, show }) {
  const canManage = ctx.can('contactcenter.manage');

  // ------------------------------------------------------------------ live wall
  async function wallTab(root) {
    const draw = async () => {
      const w = await api.get(`${base}/contact-center/wall`);
      const cb = await api.get(`${base}/contact-center/callbacks`);
      const c = w.counts; const q = w.queueToday; const d = w.dispositionsToday;
      const agentCard = (a) => h('div', { class: 'card card-pad stack-sm', 'data-testid': 'wall-agent' },
        h('div', { class: 'row-wrap' }, avatar(a.name, true), h('strong', null, a.name), h('span', { class: 'spacer' }), agentStateBadge(a.state)),
        h('div', { class: 'faint' }, a.state === 'OFFLINE' ? 'Signed out' : `In this state since ${timeAgo(a.stateSince)}`),
        a.skills.length > 0 && h('div', { class: 'chips' }, ...a.skills.map((s) => h('span', { class: 'chip' }, `${s.key} ${s.level}`))),
        h('div', { class: 'faint num' }, `${a.today.offered} offered, ${a.today.connected} taken, ${a.today.missed} missed`),
        a.missingDispositions > 0 && badge(`${a.missingDispositions} call${a.missingDispositions > 1 ? 's' : ''} without a disposition`, 'warn'));
      mount(root, h('div', { class: 'stack' },
        h('div', { class: 'grid grid-4' }, tile('Available now', c.eligibleNow, `${c.available} available in total`), tile('On a call', c.busy + c.ringing, `${c.ringing} ringing`), tile('Waiting callers', c.waiting, c.waiting ? 'Customers are holding' : 'Nobody is holding', c.waiting ? 'warn' : undefined), tile('Callbacks open', c.callbacksOpen, `${c.callbacksOverdue} overdue`, c.callbacksOverdue ? 'bad' : undefined)),
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Agents'), h('span', { class: 'faint' }, `Updated ${timeAgo(w.at)}. Refreshes every 10 seconds.`)),
          w.agents.length ? h('div', { class: 'card-body' }, h('div', { class: 'grid grid-3' }, ...w.agents.map(agentCard))) : emptyState({ iconName: 'headset', title: 'No active agents', text: 'Add agents on the Team tab. They appear here with their state and skills.' })),
        h('div', { class: 'grid grid-2' },
          h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Callers waiting')),
            w.waiting.length ? tableOf(['Place', 'Waited', 'Estimate told', 'Needs'], w.waiting.map((x) => h('tr', null, h('td', { class: 'num' }, `#${x.position}`), h('td', { class: 'num' }, clock(x.waitedSeconds)), h('td', { class: 'num' }, minutes(x.estimatedWaitSeconds)), h('td', null, x.requiredSkills.length ? x.requiredSkills.join(', ') : 'Anyone'))))
              : emptyState({ iconName: 'phone', title: 'Nobody is waiting', text: 'When no agent can take a call and the queue is on, the customer waits here and hears their place.' })),
          h('section', { class: 'card card-pad stack' }, h('h3', null, 'Last 24 hours'),
            h('div', { class: 'grid grid-2' },
              tile('Entered the queue', q.entered, `${q.handedToAgent} handed to an agent`), tile('Average wait', minutes(q.averageWaitSeconds), `Longest ${minutes(q.longestWaitSeconds)}`),
              tile('Handed within 30 s', percent(q.handedWithin30Seconds), 'Of callers who reached an agent'), tile('Abandoned', percent(q.abandonRate), `${q.callbackRequested} chose a callback, ${q.timedOut} timed out`, q.abandonRate > 20 ? 'warn' : undefined),
              tile('Dispositions recorded', d.recorded, `${d.callsTaken} calls taken`), tile('Without a disposition', d.withoutDisposition, `${d.followUpsDue} follow-ups due`, d.withoutDisposition ? 'warn' : undefined)))),
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Callback queue'), h('span', { class: 'faint' }, 'Oldest due first. Numbers are hidden here; agents see them in their own list, which is recorded.')),
          cb.items.length ? tableOf(['Order', 'Reason', 'Due', 'Waiting', 'Number', 'Status'], cb.items.map((x) => h('tr', null, h('td', null, x.externalOrderId ?? '-'), h('td', null, x.reason.replace(/_/g, ' ')), h('td', { class: 'faint' }, formatDateTime(x.dueAt, tz)), h('td', { class: 'num' }, `${x.waitingMinutes} min`), h('td', { class: 'num faint' }, x.phone ?? '-'), h('td', null, x.overdue ? badge('Overdue', 'bad') : badge('Open', 'info')))))
            : emptyState({ iconName: 'check', title: 'No open callbacks', text: 'Callback requests from failed transfers and from callers who chose a callback show here.' }))));
    };
    await draw();
    const timer = setInterval(() => { if (!root.isConnected) { clearInterval(timer); return; } draw().catch(() => {}); }, 10_000);
    timer.unref?.(); // a timer id in a browser has no unref; in Node it keeps the process from waiting on a screen nobody is looking at
  }

  // ------------------------------------------------------------------ skills
  async function skillsTab(root) {
    const r = await api.get(`${base}/contact-center/skills`);
    const active = r.items.filter((s) => !s.archived);
    function addSkill() {
      const key = field({ label: 'Key', name: 'key', placeholder: 'billing', hint: 'Lowercase letters, digits and underscores. Use lang_en for a language: customers who speak English are then offered to agents with that skill.' });
      const label = field({ label: 'Name', name: 'label', placeholder: 'Billing questions' }); const description = field({ label: 'Description (optional)', name: 'description', required: false, maxlength: 200 });
      const err = h('div', { class: 'error', role: 'alert' });
      const submit = button({ label: 'Add skill', kind: 'primary', onClick: () => form.requestSubmit() });
      const form = h('form', { class: 'stack', novalidate: true }, key.el, label.el, description.el, err);
      const dialog = openModal({ title: 'Add a skill', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
      form.addEventListener('submit', async (e) => { e.preventDefault(); err.textContent = ''; try { await busy(submit, () => api.post(`${base}/contact-center/skills`, { key: key.input.value.trim(), label: label.input.value.trim(), ...(description.input.value.trim() ? { description: description.input.value.trim() } : {}) })); dialog.close(); toast({ title: 'Skill added' }); show(); } catch (ex) { err.textContent = ex.details?.map((d) => d.message).join(' ') || ex.message; } });
    }
    function editAgent(a) {
      const rows = active.map((s) => { const has = a.skills.find((x) => x.key === s.key); const box = checkbox({ label: s.label, name: s.key, checked: Boolean(has), hint: s.key }); const level = selectField({ label: 'Level', name: `l_${s.key}`, small: true, value: String(has?.level ?? 3), options: [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `Level ${n}` })) }); return { s, box, level }; });
      const err = h('div', { class: 'error', role: 'alert' });
      const submit = button({ label: 'Save skills', kind: 'primary', onClick: async (e) => { err.textContent = ''; try { await busy(e.currentTarget, () => api.put(`${base}/agents/${a.agentId}/skills`, { skills: rows.filter((x) => x.box.input.checked).map((x) => ({ key: x.s.key, level: Number(x.level.select.value) })) })); dialog.close(); toast({ title: 'Skills saved' }); show(); } catch (ex) { err.textContent = ex.details?.map((d) => d.message).join(' ') || ex.message; } } });
      const dialog = openModal({ title: `Skills of ${a.name}`, description: 'Level 1 is basic, 5 is expert. Levels are for your own reference; routing looks only at whether the agent has the skill.', content: h('div', { class: 'stack' }, ...rows.map((x) => h('div', { class: 'row-wrap' }, x.box.el, x.level.el)), err), actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
    }
    mount(root, h('div', { class: 'stack' },
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Skills'), canManage && button({ label: 'Add skill', iconName: 'plus', kind: 'primary', onClick: addSkill })),
        r.items.length ? tableOf(['Skill', 'Key', 'Agents', 'Status', canManage && ''].filter((x) => x !== false), r.items.map((s) => h('tr', null, h('td', null, h('div', { class: 'name' }, s.label), s.description && h('div', { class: 'sub' }, s.description)), h('td', { class: 'num' }, s.key), h('td', { class: 'num' }, s.agentCount), h('td', null, s.archived ? badge('Archived', 'plain') : badge('Active', 'ok')),
          canManage && h('td', { class: 'cell-actions' }, button({ label: s.archived ? 'Restore' : 'Archive', size: 'sm', onClick: (e) => busy(e.currentTarget, () => api.patch(`${base}/contact-center/skills/${s.id}`, { archived: !s.archived }).then(show).catch(failToast('Could not change the skill'))) })))))
          : emptyState({ iconName: 'headset', title: 'No skills yet', text: 'A skill is a named ability, such as a language or a topic. Give skills to agents, then choose on the Queue and settings tab how calls are matched to them.' })),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Who has which skill')),
        r.agents.length ? tableOf(['Agent', 'Status', 'Skills', canManage && ''].filter((x) => x !== false), r.agents.map((a) => h('tr', null, h('td', { class: 'name' }, a.name), h('td', null, agentStateBadge(a.state)), h('td', null, a.skills.length ? h('div', { class: 'chips' }, ...a.skills.map((s) => h('span', { class: `chip${s.archived ? ' chip-off' : ''}` }, `${s.label} ${s.level}`))) : h('span', { class: 'faint' }, 'No skills')), canManage && h('td', { class: 'cell-actions' }, button({ label: 'Edit skills', size: 'sm', disabled: active.length === 0, onClick: () => editAgent(a) })))))
          : emptyState({ iconName: 'headset', title: 'No agents', text: 'Add agents on the Team tab first.' }))));
  }

  // ------------------------------------------------------------------ queue and settings
  async function queueTab(root) {
    const [r, skills, queue] = await Promise.all([api.get(`${base}/contact-center/settings`), api.get(`${base}/contact-center/skills`), api.get(`${base}/contact-center/queue`)]);
    const s = r.settings;
    const queueOn = checkbox({ label: 'Hold callers in a queue when no agent is free', name: 'queueEnabled', checked: s.queueEnabled, hint: 'The caller hears their place and an estimate, and may press 1 for a callback. Without it, the fallback number or a callback is used at once.' });
    const wait = field({ label: 'Longest wait (seconds)', name: 'maxWaitSeconds', type: 'number', value: String(s.maxWaitSeconds), hint: '15 to 600. After this the call goes to the fallback number, or a callback is created.' });
    const every = field({ label: 'Announce every (seconds)', name: 'announceEverySeconds', type: 'number', value: String(s.announceEverySeconds), hint: '10 to 120. How often the platform checks again and repeats the announcement.' });
    const offer = checkbox({ label: 'Offer a callback key', name: 'offerCallbackKey', checked: s.offerCallbackKey, hint: 'Press 1 to leave the queue and get a callback.' });
    const mode = selectField({ label: 'Skill routing', name: 'skillMode', value: s.skillMode, options: r.options.skillModes.map((m) => ({ value: m, label: SKILL_MODE_LABEL[m] })), hint: 'Ignore: skills play no part. Prefer: agents with the skills are offered the call first. Only: nobody else is offered it.' });
    const activeSkills = skills.items.filter((x) => !x.archived);
    const defaults = activeSkills.map((x) => ({ x, box: checkbox({ label: x.label, name: x.key, checked: s.defaultSkills.includes(x.key), hint: x.key }) }));
    const warm = selectField({ label: 'Warm transfer', name: 'warmTransfer', value: s.warmTransfer, options: [{ value: 'off', label: 'Off: connect the customer straight away' }, { value: 'when_supported', label: 'On, for providers that support it' }], hint: 'The agent hears the order number before the customer is connected.' });
    const whisper = checkbox({ label: 'Speak the order number to the agent', name: 'whisperEnabled', checked: s.whisperEnabled, hint: 'Never the customer phone number.' });
    const requireDisp = checkbox({ label: 'Require a disposition after each call', name: 'requireDisposition', checked: s.requireDisposition, hint: 'The agent stays in wrap-up until they record how the call ended, for up to 10 minutes after wrap-up time.' });
    const soft = checkbox({ label: 'Allow browser calling (softphone)', name: 'softphoneEnabled', checked: s.softphoneEnabled, hint: 'Agents can start a browser session when the provider offers one.' });
    const pop = r.options.screenPopFields.map((f) => ({ f, box: checkbox({ label: POP_LABEL[f], name: f, checked: s.screenPopFields.includes(f) }) }));
    const err = h('div', { class: 'error', role: 'alert' });
    const save = button({ label: 'Save settings', kind: 'primary', type: 'submit', disabled: !canManage });
    const form = h('form', { class: 'stack', novalidate: true },
      h('h3', null, 'Queue'), queueOn.el, h('div', { class: 'form-grid' }, wait.el, every.el), offer.el,
      h('h3', null, 'Skill routing'), mode.el, activeSkills.length ? h('div', { class: 'stack-sm' }, h('div', { class: 'faint' }, 'Skills every transferred call needs'), h('div', { class: 'check-grid' }, ...defaults.map((d) => d.box.el))) : h('p', { class: 'muted' }, 'Add skills on the Skills tab to use them here.'),
      h('h3', null, 'Transfer and after-call work'), warm.el, whisper.el, requireDisp.el, soft.el,
      h('h3', null, 'Screen-pop'), h('p', { class: 'muted' }, 'What an agent sees about a call that is offered to them. The phone number is never shown.'), h('div', { class: 'check-grid' }, ...pop.map((p) => p.box.el)), err, canManage && h('div', null, save));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      try {
        await busy(save, () => api.patch(`${base}/contact-center/settings`, {
          queueEnabled: queueOn.input.checked, maxWaitSeconds: Number(wait.input.value), announceEverySeconds: Number(every.input.value), offerCallbackKey: offer.input.checked, skillMode: mode.select.value, defaultSkills: defaults.filter((d) => d.box.input.checked).map((d) => d.x.key),
          warmTransfer: warm.select.value, whisperEnabled: whisper.input.checked, requireDisposition: requireDisp.input.checked, softphoneEnabled: soft.input.checked, screenPopFields: pop.filter((p) => p.box.input.checked).map((p) => p.f),
        }));
        toast({ title: 'Settings saved' }); show();
      } catch (ex) { err.textContent = ex.details?.map((d) => `${d.path}: ${d.message}`).join(' ') || ex.message; }
    });
    const st = queue.stats;
    mount(root, h('div', { class: 'grid grid-2' },
      h('section', { class: 'card card-pad stack' }, form),
      h('div', { class: 'stack' },
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'What your providers can do'),
          r.providers.length ? tableOf(['Account', 'Warm transfer', 'Browser calling'], r.providers.map((p) => h('tr', null, h('td', null, h('div', { class: 'name' }, p.label), h('div', { class: 'sub' }, p.environment)), h('td', null, p.warmTransfer ? badge('Supported', 'ok') : badge('Not offered', 'plain')), h('td', null, p.softphone ? badge('Supported', 'ok') : badge('Not offered', 'plain')))))
            : h('p', { class: 'muted' }, 'No active provider account.'),
          banner('info', 'These features depend on the telephony provider. A setting here does nothing for an account that does not offer the feature, and the platform never assumes support it has not been told about.')),
        h('section', { class: 'card card-pad stack' }, h('h3', null, 'Queue, last 24 hours'), h('div', { class: 'grid grid-2' }, tile('Entered', st.entered), tile('Handed to an agent', st.handedToAgent), tile('Average wait', minutes(st.averageWaitSeconds)), tile('Abandon rate', percent(st.abandonRate))),
          h('p', { class: 'faint' }, `The estimate callers hear comes from recent call length (about ${minutes(st.averageHandleSeconds)} per call) and the number of agents who could take the call. It is spoken as "about".`)))));
  }

  // ------------------------------------------------------------------ dispositions
  async function dispositionsTab(root) {
    const [r, sum] = await Promise.all([api.get(`${base}/contact-center/dispositions`), api.get(`${base}/contact-center/dispositions/summary`)]);
    function editor(existing) {
      const code = field({ label: 'Key', name: 'code', value: existing?.code ?? '', readonly: Boolean(existing), placeholder: 'vip_customer', hint: existing ? 'The key cannot change, so history keeps its meaning.' : 'Lowercase letters, digits and underscores.' });
      const label = field({ label: 'Name', name: 'label', value: existing?.label ?? '' });
      const category = selectField({ label: 'Category', name: 'category', value: existing?.category ?? 'other', options: r.categories.map((c) => ({ value: c, label: CATEGORY_LABEL[c] })) });
      const needNote = checkbox({ label: 'The agent must write a note', name: 'requiresNote', checked: existing?.requiresNote ?? false });
      const err = h('div', { class: 'error', role: 'alert' });
      const submit = button({ label: existing ? 'Save' : 'Add code', kind: 'primary', onClick: () => form.requestSubmit() });
      const form = h('form', { class: 'stack', novalidate: true }, ...(existing ? [] : [code.el]), label.el, category.el, needNote.el, err);
      const dialog = openModal({ title: existing ? `Edit ${existing.label}` : 'Add a disposition code', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
      form.addEventListener('submit', async (e) => { e.preventDefault(); err.textContent = ''; try { await busy(submit, () => (existing ? api.patch(`${base}/contact-center/dispositions/${existing.id}` , { label: label.input.value.trim(), category: category.select.value, requiresNote: needNote.input.checked }) : api.post(`${base}/contact-center/dispositions`, { code: code.input.value.trim(), label: label.input.value.trim(), category: category.select.value, requiresNote: needNote.input.checked }))); dialog.close(); toast({ title: 'Saved' }); show(); } catch (ex) { err.textContent = ex.details?.map((d) => d.message).join(' ') || ex.message; } });
    }
    mount(root, h('div', { class: 'stack' },
      h('div', { class: 'grid grid-4' }, tile('Recorded, 24 h', sum.recorded), tile('Calls taken', sum.callsTaken), tile('Without a disposition', sum.withoutDisposition, undefined, sum.withoutDisposition ? 'warn' : undefined), tile('Follow-ups due', sum.followUpsDue)),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Disposition codes'), canManage && button({ label: 'Add code', iconName: 'plus', kind: 'primary', onClick: () => editor(null) })),
        tableOf(['Code', 'Category', 'Note', 'Used, 24 h', 'Status', canManage && ''].filter((x) => x !== false), r.items.map((c) => h('tr', null, h('td', null, h('div', { class: 'name' }, c.label), h('div', { class: 'sub num' }, c.code)), h('td', null, badge(CATEGORY_LABEL[c.category], CATEGORY_KIND[c.category])), h('td', null, c.requiresNote ? 'Required' : 'Optional'), h('td', { class: 'num' }, sum.byCode[c.code] ?? 0), h('td', null, c.active ? badge('Active', 'ok') : badge('Off', 'plain')),
          canManage && h('td', { class: 'cell-actions' }, h('div', { class: 'row-wrap' }, button({ label: 'Edit', size: 'sm', onClick: () => editor(c) }), button({ label: c.active ? 'Turn off' : 'Turn on', size: 'sm', onClick: (e) => busy(e.currentTarget, () => api.patch(`${base}/contact-center/dispositions/${c.id}`, { active: !c.active }).then(show).catch(failToast('Could not change the code'))) })))))),
        banner('info', 'Codes are never deleted, only turned off, so older calls keep their meaning. An agent records one for each call they take.'))));
  }

  // ------------------------------------------------------------------ quality review
  async function qualityTab(root) {
    const [sum, list] = await Promise.all([api.get(`${base}/quality/summary`), api.get(`${base}/quality/reviews?limit=30`)]);
    const scorecard = sum.scorecard;
    function review(existing, call) {
      const scores = Object.fromEntries(scorecard.map((c) => [c.key, selectField({ label: `${c.label}${c.weight > 1 ? ` (counts ${c.weight}x)` : ''}`, name: c.key, small: true, value: String(existing?.scores?.[c.key] ?? ''), options: [{ value: '', label: 'Not scored' }, ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} of 5` }))] })]));
      const comment = field({ label: 'Comment', name: 'comment', required: false, value: existing?.comment ?? '', maxlength: 1000, placeholder: 'What went well' }); const coaching = field({ label: 'Coaching note for the agent', name: 'coaching', required: false, value: existing?.coachingNote ?? '', maxlength: 1000, placeholder: 'One thing to try next time' });
      const err = h('div', { class: 'error', role: 'alert' });
      const body = () => ({ scores: Object.fromEntries(Object.entries(scores).filter(([, f]) => f.select.value).map(([k, f]) => [k, Number(f.select.value)])), comment: comment.input.value, coachingNote: coaching.input.value });
      const send = (submit) => async (e) => { err.textContent = ''; try { await busy(e.currentTarget, () => (existing ? api.patch(`${base}/quality/reviews/${existing.id}`, { ...body(), submit }) : api.post(`${base}/quality/reviews`, { callId: call.callId, ...body(), submit }))); dialog.close(); toast({ title: submit ? 'Review submitted' : 'Draft saved' }); show(); } catch (ex) { err.textContent = ex.details?.map((d) => `${d.path}: ${d.message}`).join(' ') || ex.message; } };
      const dialog = openModal({ title: `Review of ${existing?.agentName ?? call.agentName}`, description: 'A submitted review is final and visible to the agent. Reviews hold scores and written notes only; no recording or transcript is opened.', content: h('div', { class: 'stack' }, h('div', { class: 'form-grid' }, ...Object.values(scores).map((f) => f.el)), comment.el, coaching.el, err), actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), button({ label: 'Save draft', onClick: send(false) }), button({ label: 'Submit review', kind: 'primary', onClick: send(true) })], wide: true });
    }
    const STATUS = { draft: ['Draft', 'plain'], submitted: ['Submitted', 'info'], acknowledged: ['Acknowledged', 'ok'] };
    mount(root, h('div', { class: 'stack' },
      h('div', { class: 'grid grid-4' }, tile('Reviews, 30 days', sum.totals.reviews), tile('Average score', sum.totals.averageScore ?? '-', 'Out of 100'), tile('Awaiting acknowledgement', sum.totals.awaitingAcknowledgement), tile('Calls not reviewed', sum.unreviewed.length)),
      h('div', { class: 'grid grid-2' },
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'By agent')),
          sum.agents.length ? tableOf(['Agent', 'Reviews', 'Average', 'Acknowledged'], sum.agents.map((a) => h('tr', null, h('td', { class: 'name' }, a.name), h('td', { class: 'num' }, a.reviews), h('td', null, badge(String(a.averageScore), scoreKind(a.averageScore))), h('td', { class: 'num' }, `${a.acknowledged} of ${a.reviews}`)))) : emptyState({ iconName: 'chart', title: 'No submitted reviews', text: 'Review calls from the list. Scores here are averages of submitted reviews.' })),
        h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Calls to review')),
          sum.unreviewed.length ? tableOf(['Taken', 'Agent', 'Length', ''], sum.unreviewed.map((c) => h('tr', null, h('td', { class: 'faint' }, formatDateTime(c.takenAt, tz)), h('td', null, c.agentName), h('td', { class: 'num' }, clock(c.durationSeconds)), h('td', { class: 'cell-actions' }, button({ label: 'Review', size: 'sm', onClick: () => review(null, c) }))))) : emptyState({ iconName: 'check', title: 'Nothing waiting', text: 'Calls that agents took in the last 30 days and nobody has reviewed show here.' }))),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Recent reviews')),
        list.items.length ? tableOf(['Updated', 'Agent', 'Order', 'Score', 'Status', ''], list.items.map((r) => h('tr', null, h('td', { class: 'faint' }, formatDateTime(r.updatedAt, tz)), h('td', null, r.agentName), h('td', null, r.externalOrderId ?? '-'), h('td', null, r.totalScore === null ? '-' : badge(String(r.totalScore), scoreKind(r.totalScore))), h('td', null, badge(STATUS[r.status][0], STATUS[r.status][1])), h('td', { class: 'cell-actions' }, r.status === 'draft' ? button({ label: 'Continue', size: 'sm', onClick: () => review(r, null) }) : h('span', { class: 'faint' }, r.acknowledgedNote ? `Reply: ${r.acknowledgedNote}` : ''))))) : emptyState({ iconName: 'chart', title: 'No reviews yet', text: 'Start with a call from the list above.' }))));
  }

  return { wall: wallTab, skills: skillsTab, queue: queueTab, dispositions: dispositionsTab, quality: qualityTab };
}

/**
 * The agent's own workbench on the My console tab: open the screen-pop of a call, write notes, record how it ended, read quality reviews, and start a
 * browser session. Returns the cards to append and a function that opens the screen-pop for a call.
 */
export async function agentWorkbench(ctx, { base, tz, show }) {
  const openCall = async (callId, orderLabel) => {
    let pop; let codes;
    try { [pop, codes] = await Promise.all([api.get(`${base}/agents/me/calls/${callId}/context`), api.get(`${base}/agents/me/dispositions`)]); } catch (e) { failToast('Could not open the call')(e); return; }
    const notesBox = h('div', { class: 'stack-sm' });
    const drawNotes = (list) => mount(notesBox, ...(list.length ? list.map((n) => h('div', { class: 'note-line' }, h('div', null, n.body), h('div', { class: 'faint' }, formatDateTime(n.createdAt, tz)))) : [h('p', { class: 'faint' }, 'No notes yet.')]));
    drawNotes(pop.notes);
    const noteField = field({ label: 'Add a note', name: 'note', required: false, maxlength: 1000, placeholder: 'What the customer said or asked for. Never card numbers.' });
    const noteErr = h('div', { class: 'error', role: 'alert' });
    const addNote = button({ label: 'Add note', size: 'sm', onClick: async (e) => { noteErr.textContent = ''; if (!noteField.input.value.trim()) return; try { const r = await busy(e.currentTarget, () => api.post(`${base}/agents/me/calls/${callId}/notes`, { body: noteField.input.value.trim() })); pop.notes.push(r.note); drawNotes(pop.notes); noteField.input.value = ''; } catch (ex) { noteErr.textContent = ex.details?.map((d) => d.message).join(' ') || ex.message; } } });
    const code = selectField({ label: 'How did the call end?', name: 'code', value: pop.disposition?.code ?? '', options: [{ value: '', label: 'Choose' }, ...codes.items.map((c) => ({ value: c.code, label: `${c.label}${c.requiresNote ? ' (note needed)' : ''}` }))] });
    const dnote = field({ label: 'Note for this outcome', name: 'dnote', required: false, maxlength: 1000, value: pop.disposition?.note ?? '' });
    const follow = field({ label: 'Follow up on (optional)', name: 'follow', type: 'datetime-local', required: false });
    const dErr = h('div', { class: 'error', role: 'alert' });
    const save = button({ label: pop.disposition ? 'Update outcome' : 'Save outcome', kind: 'primary', onClick: async (e) => { dErr.textContent = ''; if (!code.select.value) { dErr.textContent = 'Choose how the call ended.'; return; } try { await busy(e.currentTarget, () => api.post(`${base}/agents/me/calls/${callId}/disposition`, { code: code.select.value, ...(dnote.input.value.trim() ? { note: dnote.input.value.trim() } : {}), ...(follow.input.value ? { followUpAt: new Date(follow.input.value).toISOString() } : {}) })); toast({ title: 'Outcome saved' }); dialog.close(); show(); } catch (ex) { dErr.textContent = ex.details?.map((d) => d.message).join(' ') || ex.message; } } });
    const section = (title, ...children) => h('div', { class: 'stack-sm' }, h('h4', null, title), ...children);
    const kv = (k, v) => h('div', { class: 'row-wrap' }, h('span', { class: 'faint', style: 'min-width:120px' }, k), h('span', null, v));
    const parts = [];
    if (pop.customer) parts.push(section('Customer', kv('First name', pop.customer.firstName ?? '-'), kv('Language', (pop.customer.language ?? '-').toUpperCase()), kv('Earlier calls', String(pop.customer.previousCalls))));
    if (pop.order) parts.push(section(`Order ${pop.order.orderNumber}`, kv('Status', pop.order.status.replace(/_/g, ' ')), kv('Items', pop.order.items.map((i) => `${i.quantity} x ${i.name}`).join(', ')), kv('Total', `${(pop.order.totalMinor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${pop.order.currency}`)));
    if (pop.history) parts.push(section('Earlier calls', pop.history.length ? h('ul', { class: 'plain-list' }, ...pop.history.map((x) => h('li', null, `${formatDateTime(x.at, tz)}: ${String(x.outcome).replace(/_/g, ' ')}${x.disposition ? ` (${x.disposition})` : ''}`))) : h('p', { class: 'faint' }, 'No earlier calls.'), ...(pop.recentNotes?.length ? [h('div', { class: 'faint' }, 'Earlier notes'), ...pop.recentNotes.map((n) => h('div', { class: 'note-line' }, n.body))] : [])));
    if (pop.tickets) parts.push(section('Open tickets', pop.tickets.length ? h('ul', { class: 'plain-list' }, ...pop.tickets.map((x) => h('li', null, `${x.title} (${x.priority})`))) : h('p', { class: 'faint' }, 'None.')));
    if (pop.aiSummary) parts.push(section('AI assistant summary', h('p', null, pop.aiSummary.summary), pop.aiSummary.handoffReason && h('p', { class: 'faint' }, `Handed over because: ${pop.aiSummary.handoffReason.replace(/_/g, ' ')}`)));
    if (pop.requiredSkills.length) parts.push(h('div', { class: 'chips' }, ...pop.requiredSkills.map((s) => h('span', { class: 'chip' }, `Needs ${s}`))));
    const dialog = openModal({ title: `Call ${orderLabel ?? ''}`.trim(), description: 'The phone number is never shown here.', wide: true,
      content: h('div', { class: 'grid grid-2' }, h('div', { class: 'stack' }, ...parts), h('div', { class: 'stack' }, section('Notes', notesBox, noteField.el, noteErr, h('div', null, addNote)), section('Outcome', code.el, dnote.el, follow.el, dErr))),
      actions: [button({ label: 'Close', onClick: () => dialog.close() }), save] });
  };

  const q = ctx.can('quality.read.own') ? await api.get(`${base}/agents/me/quality`).catch(() => ({ items: [] })) : { items: [] };
  const sp = await api.get(`${base}/agents/me/softphone`).catch(() => ({ available: false, reason: 'Could not check.' }));
  const softBox = h('div', { class: 'stack-sm' });
  const drawSoft = (state, session) => mount(softBox,
    h('div', { class: 'row-wrap' }, state.available ? badge('Available', 'ok') : badge('Not available', 'plain')),
    h('p', { class: 'muted' }, state.available ? `Your provider (${state.provider}) can issue a browser calling session.` : state.reason),
    session && h('div', { class: 'stack-sm' }, banner(session.session.media ? 'ok' : 'info', session.mode === 'simulated' ? 'A simulated session was issued. The sandbox carries no audio, so no call is made in the browser.' : 'Your browser session is ready.'), h('div', { class: 'faint num' }, `Session ${session.session.id}, expires ${formatDateTime(session.session.expiresAt, tz)}`)),
    state.available && !session && button({ label: 'Start a browser session', onClick: async (e) => { try { const r = await busy(e.currentTarget, () => api.post(`${base}/agents/me/softphone/session`, {})); drawSoft(state, r); } catch (ex) { failToast('Could not start a session')(ex); } } }));
  drawSoft(sp, null);
  const reviewRow = (r) => h('div', { class: 'card-pad stack-sm review-row' },
    h('div', { class: 'row-wrap' }, badge(String(r.totalScore), scoreKind(r.totalScore)), h('strong', null, `Order ${r.externalOrderId ?? '-'}`), h('span', { class: 'faint' }, formatDateTime(r.submittedAt, tz)), h('span', { class: 'spacer' }), r.acknowledgedAt ? badge('Acknowledged', 'ok') : button({ label: 'Acknowledge', size: 'sm', onClick: () => ack(r) })),
    r.comment && h('p', null, r.comment), r.coachingNote && h('div', { class: 'coach' }, h('strong', null, 'Coaching: '), r.coachingNote));
  function ack(r) {
    const note = field({ label: 'Reply (optional)', name: 'note', required: false, maxlength: 1000 }); const err = h('div', { class: 'error', role: 'alert' });
    const submit = button({ label: 'Acknowledge', kind: 'primary', onClick: async (e) => { try { await busy(e.currentTarget, () => api.post(`${base}/agents/me/quality/${r.id}/acknowledge`, note.input.value.trim() ? { note: note.input.value.trim() } : {})); dialog.close(); toast({ title: 'Thank you' }); show(); } catch (ex) { err.textContent = ex.details?.map((d) => d.message).join(' ') || ex.message; } } });
    const dialog = openModal({ title: 'Acknowledge this review', description: 'This tells your supervisor you have read it. You may add a short reply.', content: h('div', { class: 'stack' }, note.el, err), actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }
  const cards = [
    h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'My quality reviews')), q.items.length ? h('div', null, ...q.items.map(reviewRow)) : emptyState({ iconName: 'chart', title: 'No reviews yet', text: 'When a supervisor reviews one of your calls, the scores and coaching note appear here.' })),
    h('section', { class: 'card card-pad stack' }, h('h3', null, 'Browser calling'), softBox),
  ];
  return { cards, openCall };
}
