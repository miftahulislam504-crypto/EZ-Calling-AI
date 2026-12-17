import { h, icon, badge, banner, pageHead, skeleton, emptyState, errorState, button, field, selectField, openModal, confirmDialog, toast, tabs, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime, timeAgo } from '../lib/format.js';
import { EVENT_STATUS_KIND, ORDER_STATUS_KIND, envBadge, jsonBlock, kvList, loadMoreRow, prettyStatus, shortUrl, statusBadge } from '../lib/integration-ui.js';

const INBOUND_TYPES = [
  'order.created', 'order.updated', 'order.processing', 'order.cancelled', 'order.cancellation_requested', 'shipment.shipped', 'shipment.out_for_delivery', 'order.delivered',
  'payment.due', 'payment.received', 'appointment.upcoming', 'booking.created', 'service.completed', 'checkout.abandoned', 'callback.requested',
];
const ORDER_STATES = ['PENDING', 'CONFIRMATION_PENDING', 'CONFIRMED', 'CANCELLATION_REQUESTED', 'CANCELLED', 'PROCESSING', 'SHIPPED', 'DELIVERED'];
const ACTOR_TEXT = { website: 'your website', platform: 'the platform', customer_ivr: 'the customer on the keypad', agent: 'an agent', business_policy: 'business policy' };
const TRIGGER_TEXT = {
  confirmation_workflow_started: 'Confirmation call started', dtmf_1: 'Customer pressed 1 to confirm', dtmf_3: 'Customer pressed 3 to ask for cancellation', agent_confirmed: 'Agent confirmed the order',
  agent_recorded_cancellation_request: 'Agent recorded a cancellation request', cancellation_approved: 'Cancellation approved', cancellation_withdrawn: 'Cancellation request withdrawn',
};
const REASON_TEXT = {
  transition_not_allowed: 'Recorded, but this change is not allowed from the current state, so the order did not move.',
  terminal_state: 'Recorded, but the order was already finished.',
  already_in_state: 'Recorded, but the order was already in this state.',
  stale: 'Recorded, but a newer update had already been applied.',
  no_state_change: 'Recorded. This event does not change the state.',
};

export async function eventsPage(ctx, el, initialTab) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const tz = active.timezone;
  const canManage = ctx.can('integrations.manage');
  const state = { env: '', tab: ['events', 'orders', 'attention'].includes(initialTab) ? initialTab : 'events' };
  const body = h('div');
  const envFilter = selectField({ label: 'Environment', name: 'env', small: true, value: '', options: [{ value: '', label: 'All environments' }, { value: 'test', label: 'Test' }, { value: 'live', label: 'Live' }], onChange: (v) => { state.env = v; show(); } }).el;
  const tabHolder = h('div');
  const items = [{ id: 'events', label: 'Event log' }, { id: 'orders', label: 'Orders' }, { id: 'attention', label: 'Needs attention' }];
  const drawTabs = () => mount(tabHolder, tabs(items, state.tab, (id) => { state.tab = id; show(); }));
  drawTabs();
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Orders and events', description: 'Every event your systems send, the orders built from them, and anything that failed and can be replayed.', actions: envFilter }), tabHolder, body));

  const renderers = { events: eventsTab, orders: ordersTab, attention: attentionTab };
  async function show() {
    mount(body, h('div', { class: 'card card-pad' }, skeleton(4)));
    try { await renderers[state.tab](body); } catch (e) { mount(body, errorState(e, show)); }
  }
  const fail = (title) => (e) => toast({ title, body: e.message, kind: 'bad' });
  const money = (total) => `${total.currency} ${total.amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

  // ---------------------------------------------------------------- event log
  async function eventsTab(box) {
    const filters = { status: '', type: '', search: '' };
    let rows = []; let cursor = null; let summary = null;
    const table = h('div'); const tiles = h('div', { class: 'grid grid-4' });
    const query = () => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
      if (state.env) p.set('environment', state.env);
      if (cursor) p.set('cursor', cursor);
      p.set('limit', '25');
      return `?${p.toString()}`;
    };
    async function load(reset) {
      if (reset) { rows = []; cursor = null; }
      const r = await api.get(`${base}/events${query()}`);
      rows = rows.concat(r.items); cursor = r.nextCursor; summary = r.summary; draw();
    }
    function draw() {
      const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), h('div', { class: 'note' }, note));
      mount(tiles, tile('Received', summary.received, 'Last 24 hours'), tile('Processed', summary.processed + summary.accepted, 'Accepted and applied'), tile('Failed', summary.failed, 'Can be replayed'), tile('Rejected', summary.rejected, `${summary.duplicates} duplicates ignored`));
      if (rows.length === 0) { mount(table, emptyState({ iconName: 'inbox', title: 'No events', text: filters.status || filters.type || filters.search || state.env ? 'No event matches these filters.' : 'Events your website sends appear here. See the Developer guide on the Integrations page to send your first one.' })); return; }
      const head = h('thead', null, h('tr', null, h('th', null, 'Received'), h('th', null, 'Event'), h('th', null, 'Record'), h('th', null, 'Status'), h('th', null, h('span', { class: 'sr-only' }, 'Actions'))));
      const row = (e) => h('tr', null,
        h('td', { class: 'muted' }, h('div', null, formatDateTime(e.receivedAt, tz)), h('div', { class: 'faint' }, timeAgo(e.receivedAt))),
        h('td', null, h('div', { class: 'stack-sm' }, h('code', null, e.eventType ?? '(unreadable)'), envBadge(e.environment))),
        h('td', { class: 'muted' }, e.entityId ?? '-', e.duplicateCount > 0 && h('div', { class: 'faint' }, `${e.duplicateCount} duplicate${e.duplicateCount === 1 ? '' : 's'} ignored`)),
        h('td', null, statusBadge(EVENT_STATUS_KIND, e.status), e.errorCode && h('div', { class: 'faint' }, e.errorCode === 'VALIDATION_FAILED' ? 'Invalid content' : e.errorCode === 'INVALID_SIGNATURE' ? 'Bad signature' : 'Could not be applied')),
        h('td', { class: 'cell-actions' }, button({ label: 'View', size: 'sm', onClick: () => details(e) })));
      mount(table, h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, head, h('tbody', null, ...rows.map(row)))), cursor && loadMoreRow(() => load(false).catch(fail('Could not load more'))));
    }
    async function details(e) {
      const r = await api.get(`${base}/events/${e.id}`).catch((err) => { fail('Could not load the event')(err); return null; });
      if (!r) return;
      const ev = r.event;
      const replayable = canManage && ev.status !== 'rejected';
      const problems = ev.status === 'rejected' && Array.isArray(ev.errorDetail?.errors) ? ev.errorDetail.errors : [];
      const dialog = openModal({
        title: ev.eventType ?? 'Rejected request', description: `Record ${ev.id}`, wide: true,
        content: h('div', { class: 'stack' },
          ev.status === 'failed' && banner('bad', h('strong', null, 'Processing failed: '), ev.errorDetail?.message ?? 'The event could not be applied.', ' Fix the cause, then replay the event.'),
          ev.status === 'rejected' && banner('warn', h('strong', null, ev.errorCode === 'INVALID_SIGNATURE' ? 'Signature check failed. ' : 'The event was not valid. '), ev.errorCode === 'INVALID_SIGNATURE' ? `Reason: ${ev.errorDetail?.reason ?? 'unknown'}. The sender must send a corrected, correctly signed request.` : 'Nothing was changed. The sender must send a corrected event.'),
          problems.length > 0 && h('ul', { class: 'stack-sm' }, ...problems.map((p) => h('li', null, h('code', null, p.path), ` ${p.message}`))),
          kvList([['Status', statusBadge(EVENT_STATUS_KIND, ev.status)], ['Environment', envBadge(ev.environment)], ['Event id', ev.eventId && h('code', null, ev.eventId)], ['Business record', ev.entityId], ['Occurred', ev.occurredAt && formatDateTime(ev.occurredAt, tz)], ['Received', formatDateTime(ev.receivedAt, tz)],
            ['Schema version', ev.schemaVersion], ['Correlation id', ev.correlationId && h('code', null, ev.correlationId)], ['Duplicates ignored', ev.duplicateCount || null], ['Replayed', ev.replayCount ? `${ev.replayCount} time${ev.replayCount === 1 ? '' : 's'}` : null]]),
          r.order && h('div', { class: 'stack-sm' }, h('strong', null, 'Resulting order'), h('div', { class: 'row-wrap' }, h('code', null, r.order.orderId), statusBadge(ORDER_STATUS_KIND, r.order.status), h('span', { class: 'muted' }, `website status: ${r.order.externalStatus ?? 'none'}`))),
          h('strong', null, 'Payload'), h('p', { class: 'faint' }, 'Phone numbers are masked. Viewing this record is logged.'), jsonBlock(ev.payload)),
        actions: [button({ label: 'Close', onClick: () => dialog.close() }), replayable && button({ label: 'Replay processing', kind: 'primary', onClick: async () => { dialog.close(); await replay(e); } })],
      });
    }
    async function replay(e) {
      if (!(await confirmDialog({ title: 'Replay this event?', message: 'Processing runs again with the stored content. Older content never overwrites newer data, so this is safe to repeat. The replay is recorded in the audit log.', confirmLabel: 'Replay' }))) return;
      try {
        const r = await api.post(`${base}/events/${e.id}/replay`, {});
        toast({ title: r.status === 'failed' ? 'Replayed, but it still fails' : 'Event replayed', body: r.status === 'failed' ? r.error?.message : undefined, kind: r.status === 'failed' ? 'warn' : 'ok' });
      } catch (err) { fail('Could not replay')(err); return; }
      load(true);
    }
    const search = field({ label: 'Search', name: 'search', placeholder: 'Event id or order id', required: false });
    let timer;
    search.input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { filters.search = search.input.value.trim(); load(true).catch(fail('Search failed')); }, 300); });
    const toolbar = h('div', { class: 'toolbar' },
      selectField({ label: 'Status', name: 'status', small: true, value: '', options: [{ value: '', label: 'All statuses' }, ...['processed', 'accepted', 'failed', 'rejected'].map((s) => ({ value: s, label: prettyStatus(s) }))], onChange: (v) => { filters.status = v; load(true); } }).el,
      selectField({ label: 'Event type', name: 'type', small: true, value: '', options: [{ value: '', label: 'All event types' }, ...INBOUND_TYPES.map((t) => ({ value: t, label: t }))], onChange: (v) => { filters.type = v; load(true); } }).el,
      h('div', { class: 'search' }, icon('search', { size: 16 }), search.input), h('div', { class: 'spacer' }), button({ label: 'Refresh', size: 'sm', onClick: () => load(true).catch(fail('Could not refresh')) }));
    mount(box, h('div', { class: 'stack' }, tiles, h('div', { class: 'card' }, toolbar, table)));
    await load(true);
  }

  // ---------------------------------------------------------------- orders
  async function ordersTab(box) {
    const filters = { status: '', search: '' };
    let rows = []; let cursor = null; let counts = {};
    const table = h('div'); const chips = h('div', { class: 'count-chips' });
    const query = () => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
      if (state.env) p.set('environment', state.env);
      if (cursor) p.set('cursor', cursor);
      p.set('limit', '25');
      return `?${p.toString()}`;
    };
    async function load(reset) {
      if (reset) { rows = []; cursor = null; }
      const r = await api.get(`${base}/orders${query()}`);
      rows = rows.concat(r.items); cursor = r.nextCursor; counts = r.counts; draw();
    }
    function draw() {
      const total = Object.values(counts).reduce((t, n) => t + n, 0);
      const chip = (value, label, n) => h('button', { class: 'count-chip', type: 'button', 'aria-pressed': filters.status === value ? 'true' : 'false', onClick: () => { filters.status = value; load(true); } }, label, h('strong', null, n));
      mount(chips, chip('', 'All', total), ...ORDER_STATES.filter((s) => counts[s] > 0 || filters.status === s).map((s) => chip(s, prettyStatus(s), counts[s] ?? 0)));
      if (rows.length === 0) { mount(table, emptyState({ iconName: 'inbox', title: 'No orders', text: filters.status || filters.search ? 'No order matches these filters.' : 'Orders appear here when your website sends them with POST /orders or an order.created event.' })); return; }
      const head = h('thead', null, h('tr', null, h('th', null, 'Order'), h('th', null, 'Customer'), h('th', { class: 'num' }, 'Total'), h('th', null, 'Status'), h('th', null, 'Updated'), h('th', null, h('span', { class: 'sr-only' }, 'Actions'))));
      const row = (o) => h('tr', null,
        h('td', null, h('div', { class: 'stack-sm' }, h('strong', null, o.orderId), envBadge(o.environment))),
        h('td', null, h('div', null, o.customer.name), h('div', { class: 'faint' }, o.customer.phone ?? 'No valid phone number'), o.customer.phoneStatus !== 'valid' && badge('Phone needs fixing', 'warn')),
        h('td', { class: 'num' }, money(o.total)),
        h('td', null, h('div', { class: 'stack-sm' }, statusBadge(ORDER_STATUS_KIND, o.status), o.externalStatus && h('span', { class: 'faint' }, `Website: ${o.externalStatus}`))),
        h('td', { class: 'muted' }, timeAgo(o.updatedAt)),
        h('td', { class: 'cell-actions' }, button({ label: 'View', size: 'sm', onClick: () => details(o) })));
      mount(table, h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, head, h('tbody', null, ...rows.map(row)))), cursor && loadMoreRow(() => load(false).catch(fail('Could not load more'))));
    }
    async function details(o) {
      const r = await api.get(`${base}/orders/${o.id}`).catch((err) => { fail('Could not load the order')(err); return null; });
      if (!r) return;
      const order = r.order;
      const dialog = openModal({
        title: `Order ${order.orderId}`, description: 'Viewing this record is logged because it holds customer details.', wide: true,
        content: h('div', { class: 'stack' },
          kvList([['Platform state', statusBadge(ORDER_STATUS_KIND, order.status)], ['Website status', order.externalStatus], ['Environment', envBadge(order.environment)], ['Customer', order.customer.name], ['Phone', order.customer.phone ?? 'No valid number'],
            ['Language', order.customer.language === 'bn' ? 'Bangla' : 'English'], ['Total', money(order.total)], ['Placed', order.placedAt && formatDateTime(order.placedAt, tz)], ['Last update', formatDateTime(order.updatedAt, tz)]]),
          order.status === 'CANCELLATION_REQUESTED' && banner('warn', h('strong', null, 'Cancellation requested. '), 'The order is not cancelled until the business decides and the website sends order.cancelled.'),
          h('strong', null, 'Items'),
          h('ul', { class: 'stack-sm' }, ...order.items.map((i) => h('li', null, `${i.quantity} x ${i.name}`))),
          h('strong', null, 'History'),
          h('ul', { class: 'timeline' }, ...r.history.map((hItem) => h('li', { class: hItem.applied ? '' : 't-warn' },
            h('div', { class: 't-title' }, `${TRIGGER_TEXT[hItem.eventType] ?? hItem.eventType}${hItem.applied && hItem.from !== hItem.to ? `: ${hItem.from ? prettyStatus(hItem.from) : 'New'} to ${prettyStatus(hItem.to)}` : ''}`),
            h('div', { class: 't-sub' }, `${formatDateTime(hItem.occurredAt, tz)}. ${hItem.applied ? `Applied by ${ACTOR_TEXT[hItem.actor] ?? hItem.actor}.` : REASON_TEXT[hItem.reason] ?? 'Recorded without change.'}`))))),
        actions: [button({ label: 'Close', onClick: () => dialog.close() })],
      });
    }
    const search = field({ label: 'Search', name: 'search', placeholder: 'Order id or customer name', required: false });
    let timer;
    search.input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { filters.search = search.input.value.trim(); load(true).catch(fail('Search failed')); }, 300); });
    const toolbar = h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search', { size: 16 }), search.input), h('div', { class: 'spacer' }), button({ label: 'Refresh', size: 'sm', onClick: () => load(true).catch(fail('Could not refresh')) }));
    mount(box, h('div', { class: 'card' }, chips, toolbar, table));
    await load(true);
  }

  // ---------------------------------------------------------------- needs attention
  async function attentionTab(box) {
    let status = 'open';
    const table = h('div');
    async function load() {
      const r = await api.get(`${base}/dead-letters?status=${status}&limit=50`);
      if (r.items.length === 0) { mount(table, emptyState({ iconName: 'check', title: status === 'open' ? 'Nothing needs attention' : 'No items', text: status === 'open' ? 'Events that cannot be processed or delivered after retries are listed here so they are never lost.' : 'Nothing here yet.' })); return; }
      const head = h('thead', null, h('tr', null, h('th', null, 'What failed'), h('th', null, 'Why'), h('th', null, 'Attempts'), h('th', null, 'When'), h('th', null, 'Status'), h('th', null, h('span', { class: 'sr-only' }, 'Actions'))));
      const row = (d) => h('tr', null,
        h('td', null, h('div', { class: 'stack-sm' }, h('code', null, d.eventType ?? '-'), h('span', { class: 'faint' }, d.source === 'webhook_delivery' ? 'Webhook delivery' : d.source === 'ingestion' ? 'Incoming event' : 'Event relay'))),
        h('td', { class: 'muted' }, shortUrl(d.reason, 110)),
        h('td', { class: 'num' }, d.attempts),
        h('td', { class: 'muted' }, timeAgo(d.createdAt)),
        h('td', null, badge(prettyStatus(d.status), d.status === 'open' ? 'warn' : d.status === 'replayed' ? 'ok' : 'plain')),
        h('td', { class: 'cell-actions' }, canManage && d.status === 'open' && h('div', { class: 'row-wrap' }, button({ label: 'Replay', size: 'sm', onClick: () => replay(d) }), button({ label: 'Dismiss', size: 'sm', onClick: () => dismiss(d) }))));
      mount(table, h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, head, h('tbody', null, ...r.items.map(row)))));
    }
    async function replay(d) {
      if (!(await confirmDialog({ title: 'Replay this item?', message: 'It is processed or delivered again. The replay is recorded in the audit log.', confirmLabel: 'Replay' }))) return;
      try {
        const r = await api.post(`${base}/dead-letters/${d.id}/replay`, {});
        toast({ title: r.result?.status === 'failed' ? 'Replayed, but it still fails' : 'Replay started', kind: r.result?.status === 'failed' ? 'warn' : 'ok' });
      } catch (e) { fail('Could not replay')(e); }
      load();
    }
    async function dismiss(d) {
      if (!(await confirmDialog({ title: 'Dismiss this item?', message: 'It stays in the log but leaves this list. Nothing is sent or processed.', confirmLabel: 'Dismiss', danger: true }))) return;
      try { await api.post(`${base}/dead-letters/${d.id}/dismiss`, {}); toast({ title: 'Dismissed' }); } catch (e) { fail('Could not dismiss')(e); }
      load();
    }
    const toolbar = h('div', { class: 'toolbar' }, selectField({ label: 'Show', name: 'status', small: true, value: 'open', options: [{ value: 'open', label: 'Open' }, { value: 'replayed', label: 'Replayed' }, { value: 'dismissed', label: 'Dismissed' }], onChange: (v) => { status = v; load(); } }).el);
    mount(box, h('div', { class: 'stack' }, banner('info', 'An item lands here when an incoming event could not be applied, or a webhook could not be delivered after every retry. Replaying is safe: your system receives the same event id again.'), h('div', { class: 'card' }, toolbar, table)));
    await load();
  }

  show();
}
