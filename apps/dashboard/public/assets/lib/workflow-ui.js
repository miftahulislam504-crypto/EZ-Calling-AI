import { h } from './h.js';
import { icon } from './icons.js';
import { badge, button } from './ui.js';
import { titleCase } from './format.js';

// Shared pieces of the Workflows pages: labels and badges, box styling, and the small editors the builder inspector is made of.

export const RUN_STATUS = { RUNNING: ['Running', 'info'], WAITING: ['Waiting', 'info'], PAUSED: ['Paused', 'warn'], COMPLETED: ['Completed', 'ok'], FAILED: ['Failed', 'bad'], CANCELLED: ['Cancelled', 'plain'] };
export const WF_STATUS = { draft: ['Draft', 'plain'], active: ['Active', 'ok'], paused: ['Paused', 'warn'], archived: ['Archived', 'plain'] };
export const runBadge = (status) => badge(...(RUN_STATUS[status] ?? [titleCase(status), 'plain']));
export const wfBadge = (status) => badge(...(WF_STATUS[status] ?? [titleCase(status), 'plain']));
export const outcomeLabel = (outcome) => (outcome ? titleCase(outcome) : 'Still going');
export const OUTCOME_KIND = { confirmed: 'ok', satisfied: 'ok', available: 'ok', acknowledged: 'ok', payment_promised: 'ok', callback_scheduled: 'info', agent_transferred: 'info', cancellation_requested: 'warn', unreached: 'warn', blocked: 'plain', unhappy: 'bad', no_response: 'warn', ticket_created: 'info' };
export const outcomeBadge = (outcome) => badge(outcomeLabel(outcome), OUTCOME_KIND[outcome] ?? 'plain');

export const NODE_ICON = { trigger: 'play', condition: 'branch', wait: 'clock', place_call: 'phone', voice_prompt: 'mic', dtmf_input: 'sliders', agent_transfer: 'headset', ai_conversation: 'globe', end_call: 'phone', retry: 'redo', send_message: 'inbox', update_order: 'layers', update_external: 'plug', update_customer: 'contacts', create_ticket: 'inbox', schedule_callback: 'clock', notify_staff: 'bell', end: 'check' };
export const GROUP_TONE = { Start: 'start', Logic: 'logic', Voice: 'voice', Actions: 'action' };

export const SEVERITY_KIND = { info: 'info', warning: 'warn', critical: 'bad' };
export const minutesLabel = (m) => (m < 60 ? `${m} min` : m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? '' : 's'}` : m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`);

/** The plain-English line(s) shown on a box. */
export function nodeSummary(node, catalog) {
  const c = node.config ?? {};
  const name = (id, list, key = 'name') => list?.find((x) => x.id === id)?.[key] ?? 'not chosen';
  switch (node.type) {
    case 'trigger': return [catalog.triggers.find((t) => t.id === c.trigger)?.label ?? 'Choose a trigger', c.trigger === 'api_event' ? c.eventType : c.trigger === 'inbound_webhook' ? (c.eventName || 'choose an event name') : c.trigger === 'order_status' ? `${c.from ? `${c.from} to ` : 'becomes '}${c.to ?? '...'}` : c.trigger === 'schedule' ? (c.mode === 'once' ? String(c.at ?? '').replace('T', ' ') : `${c.mode ?? ''} at ${c.time ?? '...'}`) : c.trigger === 'payment_due' ? `${minutesLabel(Math.abs(c.offsetMinutes ?? 0))} ${(c.offsetMinutes ?? 0) <= 0 ? 'before' : 'after'} due` : ''];
    case 'condition': return [describeRuleShort(c.rule, catalog)];
    case 'wait': return [c.mode === 'delay' ? `Wait ${minutesLabel(c.minutes ?? 0)}` : c.mode === 'until_time' ? `Until ${c.time ?? '...'} (business time)` : `Until ${c.field ?? 'event time'} ${c.offsetMinutes ? `${c.offsetMinutes < 0 ? '-' : '+'}${minutesLabel(Math.abs(c.offsetMinutes))}` : ''}`];
    case 'place_call': return ['Dials the customer', c.greeting ? `Greeting: ${c.greeting}` : null];
    case 'voice_prompt': return [truncate(c.text, 70)];
    case 'dtmf_input': return [truncate(c.prompt, 60), (c.keys ?? []).map((k) => `${k.digit}${k.label ? ` ${k.label}` : ''}`).join('  ')];
    case 'ai_conversation': return [c.goal === 'faq_only' ? 'AI assistant: approved policies only' : 'AI assistant: order, delivery, payment, policies', `Up to ${c.maxTurns ?? 8} turns, ${c.maxSeconds ?? 180} s`];
    case 'agent_transfer': return ['Connects to an agent', c.transferNumber ? `Care number ${c.transferNumber}` : 'Uses routing and the care number'];
    case 'end_call': return [c.goodbye ? truncate(c.goodbye, 60) : 'Hangs up'];
    case 'retry': return [`Up to ${c.maxRetries ?? 0} more tries, ${minutesLabel(c.gapMinutes ?? 0)} apart`];
    case 'send_message': return [`${String(c.channel ?? '').toUpperCase()} template: ${name(c.templateId, catalog.messageTemplates)}`];
    case 'update_order': return [{ start_confirmation: 'Start confirmation', confirm: 'Record confirmation', request_cancellation: 'Record cancellation request' }[c.action] ?? 'Choose an action'];
    case 'update_external': return [`Tell your system: ${c.outcome ?? '...'}`];
    case 'update_customer': return ['Record opt-out'];
    case 'create_ticket': return [truncate(c.title, 60), `Priority ${c.priority ?? 'normal'}`];
    case 'schedule_callback': return [`Call back in ${minutesLabel(c.dueMinutes ?? 0)}`];
    case 'notify_staff': return [truncate(c.title, 50), `To ${(c.roles ?? []).map((r) => titleCase(r)).join(', ') || '...'}`];
    case 'end': return [`Outcome: ${c.outcome ?? '...'}`];
    default: return [];
  }
}
const truncate = (text, n) => { const t = String(text ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}...` : t || 'Nothing written yet'; };

export function describeRuleShort(rule, catalog) {
  if (!rule) return 'No rule yet';
  if (rule.all) return rule.all.map((r) => describeRuleShort(r, catalog)).join(' and ');
  if (rule.any) return `(${rule.any.map((r) => describeRuleShort(r, catalog)).join(' or ')})`;
  if (rule.not) return `not (${describeRuleShort(rule.not, catalog)})`;
  const f = catalog.conditionFields.find((x) => x.id === rule.field); const op = catalog.operators.find((x) => x.id === rule.op);
  const value = op?.arity === 0 ? '' : rule.op?.includes('segment') ? (catalog.segments.find((s) => s.id === rule.value)?.name ?? '...') : Array.isArray(rule.value) ? rule.value.join(op.arity === 2 ? ' and ' : ', ') : String(rule.value ?? '');
  return `${f?.label ?? rule.field ?? '...'} ${op?.label ?? ''} ${value}`.trim();
}

// ---- small form pieces (each returns an element and calls onChange with the new value)

const input = (props) => h('input', { class: 'input', ...props });
export const smallSelect = (options, value, onChange, label) => {
  const el = h('select', { class: 'select select-sm', 'aria-label': label, onChange: () => onChange(el.value) }, ...options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, titleCase(String(o))]; return h('option', { value: v, selected: v === value || undefined }, t); }));
  return el;
};

/** Rule editor: groups (all or any, optionally negated) of tests on order, customer, time, call and event facts. */
export function ruleEditor({ rule, catalog, fields = catalog.conditionFields, onChange }) {
  const root = h('div', { class: 'rule-root' });
  let current = structuredClone(rule ?? { all: [{ field: fields[0].id, op: 'eq', value: '' }] });
  const defaultLeaf = () => { const f = fields[0]; return normalizeLeaf({ field: f.id, op: 'eq', value: '' }); };
  const fieldOf = (id) => catalog.conditionFields.find((f) => f.id === id) ?? (/^event\./.test(id) ? { id, label: id, type: 'any', group: 'Event data' } : null);
  const opsFor = (field) => catalog.operators.filter((o) => (field?.type === 'any' ? ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'exists'].includes(o.id) : o.types.includes(field?.type)) && !(field?.type === 'bool' && o.id === 'eq') && !(field?.type === 'segment' && false));
  function normalizeLeaf(leaf) {
    const f = fieldOf(leaf.field); const ops = opsFor(f); const op = ops.find((o) => o.id === leaf.op) ?? ops[0];
    const out = { field: leaf.field, op: op.id };
    if (op.arity === 0) return out;
    if (op.arity === 2) return { ...out, value: Array.isArray(leaf.value) && leaf.value.length === 2 ? leaf.value : [0, 0] };
    if (op.arity === 'list') return { ...out, value: Array.isArray(leaf.value) && leaf.value.length ? leaf.value : (f.options?.slice(0, 1) ?? ['']) };
    if (f.type === 'segment') return { ...out, value: typeof leaf.value === 'string' ? leaf.value : (catalog.segments[0]?.id ?? '') };
    if (f.type === 'number' || ['gt', 'gte', 'lt', 'lte'].includes(op.id)) return { ...out, value: Number.isFinite(leaf.value) ? leaf.value : 0 };
    if (f.type === 'enum') return { ...out, value: f.options.includes(leaf.value) ? leaf.value : f.options[0] };
    return { ...out, value: typeof leaf.value === 'string' ? leaf.value : '' };
  }
  const commit = () => { onChange(structuredClone(current)); draw(); };

  function leafRow(leaf, replace, remove) {
    const f = fieldOf(leaf.field); const op = catalog.operators.find((o) => o.id === leaf.op);
    const groups = [...new Set(fields.map((x) => x.group))];
    const fieldSel = h('select', { class: 'select select-sm', 'aria-label': 'Field', onChange: () => { if (fieldSel.value === '__event') { replace(normalizeLeaf({ field: 'event.value', op: 'eq', value: '' })); } else replace(normalizeLeaf({ field: fieldSel.value, op: 'eq', value: '' })); } },
      ...groups.map((g) => h('optgroup', { label: g }, ...fields.filter((x) => x.group === g).map((x) => h('option', { value: x.id, selected: x.id === leaf.field || undefined }, x.label)))),
      fields === catalog.conditionFields && h('optgroup', { label: 'Custom' }, h('option', { value: '__event', selected: !catalog.conditionFields.some((x) => x.id === leaf.field) || undefined }, 'A field from the event...')));
    const opSel = smallSelect(opsFor(f).map((o) => [o.id, o.label]), leaf.op, (v) => replace(normalizeLeaf({ ...leaf, op: v })), 'Operator');
    const parts = [fieldSel];
    if (!catalog.conditionFields.some((x) => x.id === leaf.field)) parts.push(input({ value: leaf.field, 'aria-label': 'Event field name', placeholder: 'event.amount', onChange: (e) => replace(normalizeLeaf({ ...leaf, field: e.target.value.trim() })) }));
    parts.push(opSel);
    if (op && op.arity !== 0) {
      if (op.arity === 2) parts.push(input({ type: 'number', value: leaf.value[0], 'aria-label': 'From', onChange: (e) => { leaf.value[0] = Number(e.target.value); replace(leaf); } }), h('span', { class: 'faint' }, 'and'), input({ type: 'number', value: leaf.value[1], 'aria-label': 'To', onChange: (e) => { leaf.value[1] = Number(e.target.value); replace(leaf); } }));
      else if (op.arity === 'list' && f.options) parts.push(h('div', { class: 'row-wrap' }, ...f.options.map((o) => { const box = h('input', { type: 'checkbox', checked: leaf.value.includes(o) || undefined, onChange: () => { leaf.value = box.checked ? [...leaf.value, o] : leaf.value.filter((x) => x !== o); replace(leaf); } }); return h('label', { class: 'check-chip' }, box, h('span', null, titleCase(o))); })));
      else if (op.arity === 'list') parts.push(input({ value: leaf.value.join(', '), 'aria-label': 'Values', placeholder: 'one, two', onChange: (e) => { leaf.value = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); replace(leaf); } }));
      else if (f.type === 'segment') parts.push(smallSelect(catalog.segments.map((s) => [s.id, s.name]), leaf.value, (v) => { leaf.value = v; replace(leaf); }, 'Segment'));
      else if (f.type === 'enum') parts.push(smallSelect(f.options.map((o) => [o, titleCase(o)]), leaf.value, (v) => { leaf.value = v; replace(leaf); }, 'Value'));
      else if (f.type === 'number' || ['gt', 'gte', 'lt', 'lte'].includes(op.id)) parts.push(input({ type: 'number', value: leaf.value, 'aria-label': 'Value', onChange: (e) => { leaf.value = Number(e.target.value); replace(leaf); } }));
      else parts.push(input({ value: leaf.value, 'aria-label': 'Value', onChange: (e) => { leaf.value = e.target.value; replace(leaf); } }));
    }
    return h('div', { class: 'rule-leaf' }, ...parts, button({ iconName: 'trash', kind: 'ghost', size: 'sm', onClick: remove }));
  }

  function node(rule, replace, remove, depth) {
    if (rule.not) return h('div', { class: 'rule-group rule-not' }, h('div', { class: 'rule-head' }, h('b', null, 'Not'), button({ label: 'Remove negation', kind: 'ghost', size: 'sm', onClick: () => replace(rule.not) })), node(rule.not, (r) => replace({ not: r }), () => remove(), depth + 1));
    const key = rule.all ? 'all' : rule.any ? 'any' : null;
    if (!key) return leafRow(rule, replace, remove);
    const list = rule[key];
    const kind = smallSelect([['all', 'All of these'], ['any', 'Any of these']], key, (v) => { replace({ [v]: list }); }, 'Group type');
    return h('div', { class: `rule-group depth-${depth}` },
      h('div', { class: 'rule-head' }, kind, h('div', { class: 'spacer' }),
        depth < 4 && button({ label: 'Add group', kind: 'ghost', size: 'sm', onClick: () => { list.push({ any: [defaultLeaf()] }); commit(); } }),
        button({ label: 'Not', kind: 'ghost', size: 'sm', onClick: () => replace({ not: rule }) }),
        depth > 1 && button({ iconName: 'trash', kind: 'ghost', size: 'sm', onClick: remove })),
      ...list.map((child, i) => node(child, (r) => { list[i] = r; commit(); }, () => { list.splice(i, 1); if (!list.length && depth === 1) list.push(defaultLeaf()); commit(); }, depth + 1)),
      button({ label: 'Add test', iconName: 'plus', kind: 'ghost', size: 'sm', onClick: () => { list.push(defaultLeaf()); commit(); } }));
  }
  function draw() {
    if (!current.all && !current.any && !current.not) current = { all: [current] };
    root.replaceChildren(node(current, (r) => { current = r; commit(); }, () => {}, 1));
  }
  draw();
  return root;
}

/** Keys of a keypad input box: a digit and a short label each, up to nine. */
export function keysEditor({ keys, onChange, max = 9 }) {
  const root = h('div', { class: 'stack-sm' });
  let list = structuredClone(keys ?? []);
  const draw = () => root.replaceChildren(
    ...list.map((k, i) => h('div', { class: 'row key-row' },
      input({ value: k.digit, maxlength: 1, 'aria-label': 'Key', class: 'input key-digit', onChange: (e) => { k.digit = e.target.value.slice(0, 1); onChange(structuredClone(list)); } }),
      input({ value: k.label ?? '', maxlength: 40, 'aria-label': 'Key label', placeholder: 'What this key means', onChange: (e) => { k.label = e.target.value; onChange(structuredClone(list)); } }),
      button({ iconName: 'trash', kind: 'ghost', size: 'sm', onClick: () => { list.splice(i, 1); onChange(structuredClone(list)); draw(); } }))),
    list.length < max && button({ label: 'Add key', iconName: 'plus', kind: 'ghost', size: 'sm', onClick: () => { const used = new Set(list.map((k) => k.digit)); list.push({ digit: '0123456789*#'.split('').find((d) => !used.has(d)) ?? '0', label: '' }); onChange(structuredClone(list)); draw(); } }));
  draw(); return root;
}

/** Name and value pairs (extra fields sent to your system). */
export function pairsEditor({ pairs, onChange, max = 10 }) {
  const root = h('div', { class: 'stack-sm' });
  let list = Object.entries(pairs ?? {});
  const emit = () => onChange(Object.fromEntries(list.filter(([k]) => k)));
  const draw = () => root.replaceChildren(
    ...list.map((pair, i) => h('div', { class: 'row' },
      input({ value: pair[0], placeholder: 'field_name', 'aria-label': 'Name', onChange: (e) => { pair[0] = e.target.value.trim(); emit(); } }),
      input({ value: pair[1], placeholder: 'value or {order_number}', 'aria-label': 'Value', onChange: (e) => { pair[1] = e.target.value; emit(); } }),
      button({ iconName: 'trash', kind: 'ghost', size: 'sm', onClick: () => { list.splice(i, 1); emit(); draw(); } }))),
    list.length < max && button({ label: 'Add field', iconName: 'plus', kind: 'ghost', size: 'sm', onClick: () => { list.push(['', '']); draw(); } }));
  draw(); return root;
}

/** Role check boxes (who sees a notice). */
export function rolesEditor({ roles, all, onChange }) {
  let current = [...(roles ?? [])];
  return h('div', { class: 'row-wrap' }, ...all.map((r) => { const box = h('input', { type: 'checkbox', checked: current.includes(r) || undefined, onChange: () => { current = box.checked ? [...current, r] : current.filter((x) => x !== r); onChange([...current]); } }); return h('label', { class: 'check-chip' }, box, h('span', null, titleCase(r))); }));
}

/** A textarea with chips that insert {variables} at the cursor. */
export function variableTextarea({ value, variables, onChange, rows = 3, maxlength = 600, bangla = false }) {
  const area = h('textarea', { class: `textarea${bangla ? ' bangla' : ''}`, rows, maxlength, onInput: () => onChange(area.value) }, value ?? '');
  const chips = h('div', { class: 'chips' }, ...variables.map((v) => h('button', { class: 'chip', type: 'button', title: v.help, onClick: () => { const s = area.selectionStart ?? area.value.length; area.setRangeText(`{${v.id}}`, s, area.selectionEnd ?? s, 'end'); area.focus(); onChange(area.value); } }, `{${v.id}}`)));
  return h('div', { class: 'stack-sm' }, area, chips);
}

export const iconFor = (type, size = 16) => icon(NODE_ICON[type] ?? 'flow', { size });
