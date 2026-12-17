import { h, mount, banner, badge, button, busy, confirmDialog, emptyState, field, openModal, skeleton, toast } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { timeAgo } from '../lib/format.js';
import { reasonText } from '../lib/voice-ui.js';
import { FAILURE_KIND_BADGE, FAILURE_KIND_LABEL } from '../lib/ops-ui.js';

/** The failure queue: everything that needs a person, with the safe action for each kind. */
export async function failuresTab({ ctx, base, control, fail }, root) {
  const canCalls = ctx.can('calls.manage');
  const canLetters = ctx.can('integrations.manage');
  async function load() {
    mount(root, h('div', { class: 'card card-pad' }, skeleton(4)));
    const r = await api.get(`${base}/monitor/failures`);
    const c = r.counts;
    const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));
    const done = (title) => () => { toast({ title, kind: 'ok' }); return load(); };

    function resolveCall(item) {
      const note = field({ label: 'What did you decide? (optional)', name: 'note', required: false, maxlength: 300, placeholder: 'For example: customer confirmed by phone' });
      const submit = button({ label: 'Mark as reviewed', kind: 'primary', onClick: () => form.requestSubmit() });
      const form = h('form', { class: 'stack' }, note.el);
      const dialog = openModal({ title: `Review order ${item.externalOrderId ?? ''}`, description: 'This clears the flag. The decision is kept in the call history and the audit log.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
      form.addEventListener('submit', async (e) => { e.preventDefault(); try { await busy(submit, () => api.post(`${base}/monitor/failures/calls/${item.callId}/resolve`, { note: note.input.value.trim() || undefined })); dialog.close(); await done('Marked as reviewed')(); } catch (err) { note.setError(err.message); } });
    }
    const actionsFor = (i) => {
      const out = [];
      if (i.kind === 'call_review') {
        if (control) out.push(button({ label: 'Replay', size: 'sm', onClick: (e) => busy(e.currentTarget, async () => { try { const r2 = await api.post(`${base}/monitor/failures/calls/${i.callId}/replay`); if (r2.result?.status === 'started') await done('A new call was started')(); else toast({ title: 'Not replayed', body: r2.result?.message ?? 'The order cannot be called again right now.', kind: 'info' }); } catch (err) { fail('Could not replay')(err); } }) }), button({ label: 'Reviewed', size: 'sm', onClick: () => resolveCall(i) }));
        out.push(h('a', { class: 'btn btn-sm', href: '#/calls/attention' }, 'Open'));
      } else if (i.kind === 'held_call' && canCalls) {
        out.push(button({ label: 'Start now', size: 'sm', onClick: (e) => busy(e.currentTarget, () => api.post(`${base}/calls/${i.callId}/start-now`).then(done('Call started')).catch(fail('Could not start the call'))) }), button({ label: 'Cancel call', size: 'sm', kind: 'danger', onClick: async () => { if (await confirmDialog({ title: 'Cancel this call?', message: 'The customer will not be called for this order.', confirmLabel: 'Cancel call', danger: true })) api.post(`${base}/calls/${i.callId}/cancel`).then(done('Call cancelled')).catch(fail('Could not cancel')); } }));
      } else if (i.kind === 'dead_letter' && canLetters) {
        out.push(button({ label: 'Replay', size: 'sm', onClick: (e) => busy(e.currentTarget, () => api.post(`${base}/dead-letters/${i.deadLetterId}/replay`).then(done('Replayed')).catch(fail('Could not replay'))) }), button({ label: 'Dismiss', size: 'sm', onClick: async () => { if (await confirmDialog({ title: 'Dismiss this item?', message: 'It stays in the history but leaves the queue.', confirmLabel: 'Dismiss' })) api.post(`${base}/dead-letters/${i.deadLetterId}/dismiss`).then(done('Dismissed')).catch(fail('Could not dismiss')); } }));
      } else if (i.kind === 'callback_overdue') out.push(h('a', { class: 'btn btn-sm', href: '#/calls/callbacks' }, 'Open callbacks'));
      return h('div', { class: 'row-wrap' }, ...out);
    };
    const row = (i) => h('tr', null,
      h('td', null, badge(FAILURE_KIND_LABEL[i.kind], FAILURE_KIND_BADGE[i.kind])),
      h('td', null, h('div', { class: 'name' }, i.externalOrderId ?? (i.source ? i.source.replace(/_/g, ' ') : '-')), i.phone && h('div', { class: 'faint' }, i.phone)),
      h('td', null, i.reason ? reasonText(i.reason) : '-'),
      h('td', { class: 'faint' }, timeAgo(i.since)),
      h('td', { class: 'cell-actions' }, actionsFor(i)));
    async function replayAll() {
      if (!(await confirmDialog({ title: `Replay ${c.needsReview} calls?`, message: 'A new call is started for each flagged order whose workflow has finished. Orders that already have a call running are skipped.', confirmLabel: 'Replay all' }))) return;
      try { const r2 = await api.post(`${base}/monitor/failures/replay-all`); toast({ title: `${r2.started} started, ${r2.failed} skipped`, kind: r2.failed ? 'info' : 'ok' }); load(); } catch (err) { fail('Could not replay')(err); }
    }
    mount(root, h('div', { class: 'stack' },
      h('div', { class: 'grid grid-4' }, tile('To review', c.needsReview), tile('Held for a long time', c.held, 'Waiting more than 15 minutes with a reason'), tile('Callbacks overdue', c.callbacksOverdue), tile('Dead letters', c.deadLetters, 'Events that gave up after retries')),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Failure queue'), control && c.needsReview > 0 && button({ label: 'Replay all flagged calls', size: 'sm', onClick: replayAll })),
        r.items.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Kind'), h('th', null, 'Item'), h('th', null, 'Reason'), h('th', null, 'Since'), h('th', null, ''))), h('tbody', null, ...r.items.map(row))))
          : emptyState({ iconName: 'check', title: 'Nothing needs attention', text: 'Calls that failed, were held for a long time, were blocked or are waiting too long for a callback show up here.' })),
      banner('info', 'Replaying a call starts a new call for the same order. It never repeats a call that is still running, and the contact limits, quiet hours and opt-outs still apply.')));
  }
  await load();
}
