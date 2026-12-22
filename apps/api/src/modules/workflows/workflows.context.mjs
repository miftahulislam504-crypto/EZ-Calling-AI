import { numberToBanglaWords, spokenAmount, spokenItemSummary, spokenOrderNumber } from '../../common/bangla.mjs';
import { DEFAULT_GREETING, languageKit } from '../../common/platform.mjs';
import { evaluateWindow, localParts, zonedTimeToUtcMs } from '../../common/time-zone.mjs';

const MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];

/** "আজ", "আগামীকাল" or "২৫ ডিসেম্বর", in the business time zone. */
export function spokenDate(ms, timeZone, nowMs) {
  const d = localParts(ms, timeZone); const n = localParts(nowMs, timeZone);
  if (d.dateKey === n.dateKey) return 'আজ';
  if (d.dateKey === localParts(nowMs + 86_400_000, timeZone).dateKey) return 'আগামীকাল';
  return `${numberToBanglaWords(d.day)} ${MONTHS[d.month - 1]}`;
}

/** "বিকাল তিনটা" or "সকাল নয়টা ত্রিশ মিনিট". */
export function spokenTime(ms, timeZone) {
  const { hour, minute } = localParts(ms, timeZone);
  const period = hour >= 4 && hour < 12 ? 'সকাল' : hour >= 12 && hour < 15 ? 'দুপুর' : hour >= 15 && hour < 18 ? 'বিকাল' : hour >= 18 && hour < 20 ? 'সন্ধ্যা' : 'রাত';
  return `${period} ${numberToBanglaWords(hour % 12 || 12)}টা${minute ? ` ${numberToBanglaWords(minute)} মিনিট` : ''}`;
}

const plainMoney = (minor, currency) => `${(Number(minor) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency}`;
const firstOf = (data, keys) => keys.map((k) => data?.[k]).find((x) => x !== undefined && x !== null && x !== '');
const timeOf = (value) => { const ms = Date.parse(String(value ?? '')); return Number.isFinite(ms) ? ms : null; };

/** The values a prompt, a message or a ticket can use, once spoken (Bangla words) and once plain. Frozen into the run when it starts. */
export function buildVariables({ business, order, customer, data, nowMs, numberings = [] }) {
  const tz = business.timezone;
  const currency = String(data?.currency ?? order?.currency ?? 'BDT').toUpperCase();
  const amount = Number(data?.amount ?? data?.due_amount);
  const amountMinor = Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null;
  const due = timeOf(firstOf(data, ['due_at', 'due_date']));
  const when = timeOf(firstOf(data, ['starts_at', 'appointment_at', 'booking_at', 'scheduled_at']));
  const reference = firstOf(data, ['reference', 'booking_id', 'appointment_id', 'payment_id']);
  const spoken = {
    greeting: DEFAULT_GREETING, business_name: business.name, customer_name: customer?.name ?? '', order_number: order ? spokenOrderNumber(order.external_order_id) : '',
    item_summary: order ? spokenItemSummary(order.items) : (Array.isArray(data?.items) ? spokenItemSummary(data.items) : ''), total_amount: order ? spokenAmount(Number(order.total_minor), order.currency) : '',
    due_amount: amountMinor ? spokenAmount(amountMinor, currency) : '', due_date: due ? spokenDate(due, tz, nowMs) : '', appointment_time: when ? `${spokenDate(when, tz, nowMs)} ${spokenTime(when, tz)}` : '',
    reference: reference ? String(reference) : '', callback_time: 'কিছুক্ষণের মধ্যে',
  };
  const local = (ms) => { const p = localParts(ms, tz); return `${p.dateKey} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`; };
  const plain = {
    greeting: DEFAULT_GREETING, business_name: business.name, customer_name: customer?.name ?? '', order_number: order?.external_order_id ?? '',
    item_summary: order ? (order.items ?? []).map((i) => `${i.name} x${i.quantity}`).join(', ') : '', total_amount: order ? plainMoney(order.total_minor, order.currency) : '',
    due_amount: amountMinor ? plainMoney(amountMinor, currency) : '', due_date: due ? local(due).slice(0, 10) : '', appointment_time: when ? local(when) : '', reference: reference ? String(reference) : '', callback_time: 'soon',
  };
  const spokenBy = {};
  if (numberings.includes('en')) {
    const en = languageKit;
    const day = (ms) => { const d = localParts(ms, tz); return d.dateKey === localParts(nowMs, tz).dateKey ? 'today' : d.dateKey === localParts(nowMs + 86_400_000, tz).dateKey ? 'tomorrow' : `${d.day} ${en.MONTHS_EN[d.month - 1]}`; };
    const clock = (ms) => { const p = localParts(ms, tz); return en.spokenTimeEn(p.hour, p.minute); };
    spokenBy.en = {
      greeting: en.GREETINGS.en, business_name: business.name, customer_name: customer?.name ?? '', order_number: order ? en.spokenOrderNumberEn(order.external_order_id) : '',
      item_summary: order ? en.spokenItemSummaryEn(order.items) : (Array.isArray(data?.items) ? en.spokenItemSummaryEn(data.items) : ''), total_amount: order ? en.spokenAmountEn(Number(order.total_minor), order.currency) : '',
      due_amount: amountMinor ? en.spokenAmountEn(amountMinor, currency) : '', due_date: due ? day(due) : '', appointment_time: when ? `${day(when)} at ${clock(when)}` : '', reference: reference ? String(reference) : '', callback_time: 'shortly',
    };
  }
  return { spoken, plain, ...(Object.keys(spokenBy).length ? { spokenBy } : {}) };
}

/** The event copy kept with a run: small, and without the customer's name, number or items (those live on the customer and the order). */
export function boundedEvent(data) {
  const { customer, items, ...rest } = data ?? {};
  const text = JSON.stringify(rest);
  return text.length > 4000 ? { truncated: true } : rest;
}

/** A value from the event copy by a dotted path such as event.amount or event.meta.status. */
export function eventValue(event, field) {
  let cur = event;
  for (const part of String(field).replace(/^event\./, '').split('.')) { if (cur === null || typeof cur !== 'object') return null; cur = cur[part]; }
  return cur === undefined ? null : cur;
}

/** The key that makes two events about the same thing one subject (a payment, a booking, an order). */
export const subjectKeyOf = (data, fallback) => String(firstOf(data, ['reference', 'payment_id', 'booking_id', 'appointment_id', 'checkout_id', 'service_id', 'callback_id']) ?? fallback);

export { timeOf };

/**
 * Resolve condition fields from live data. Anything that depends on an order, a customer or a run is null when that thing does not exist,
 * and the condition engine treats null as "unknown" (a positive test is false).
 */
export function createResolver(core) {
  const { services, clock } = core;
  return function resolve(fields, c) {
    const out = {};
    const business = services.businesses.get(c.businessId);
    const tz = business.timezone; const nowMs = clock.nowMs();
    const policy = services.contactPolicy.effective(c.businessId);
    for (const f of fields) {
      switch (f) {
        case 'order.status': out[f] = c.order?.status ?? null; break;
        case 'order.total': out[f] = c.order ? Number(c.order.total_minor) / 100 : null; break;
        case 'order.item_count': out[f] = c.order ? (c.order.items ?? []).length : null; break;
        case 'order.item_names': out[f] = c.order ? (c.order.items ?? []).map((i) => i.name) : null; break;
        case 'order.age_minutes': out[f] = c.order ? Math.max(Math.floor((nowMs - Date.parse(c.order.placed_at ?? c.order.created_at)) / 60_000), 0) : null; break;
        case 'customer.language': out[f] = c.customer?.language ?? null; break;
        case 'customer.consent_transactional': out[f] = c.customer ? services.customers.hasConsent(c.businessId, c.customer.id, 'transactional') : false; break;
        case 'customer.consent_promotional': out[f] = c.customer ? services.customers.hasConsent(c.businessId, c.customer.id, 'promotional') : false; break;
        case 'customer.suppressed': out[f] = c.customer ? Boolean(services.customers.findSuppression(c.businessId, c.customer.phone)) : false; break;
        case 'customer.order_count': out[f] = c.customer ? services.orders.countForPhone?.(c.businessId, c.customer.phone) ?? null : null; break;
        case 'customer.segment': out[f] = c.customer ? c.segmentIds?.(c.customer) ?? [] : []; break;
        case 'contact.in_window': out[f] = c.customer ? Boolean(/** @type {any} */ (evaluateWindow({ ms: nowMs, timeZone: tz, ...policy, customerStart: c.customer.preferred_window_start ?? null, customerEnd: c.customer.preferred_window_end ?? null })).allowed) : null; break;
        case 'business.is_open': { const p = localParts(nowMs, tz); const [sh, sm] = policy.workingStart.split(':').map(Number); const [eh, em] = policy.workingEnd.split(':').map(Number); out[f] = !policy.workingHoursEnabled || (policy.workingDays.includes(p.weekday) && !policy.holidays.includes(p.dateKey) && p.minutesOfDay >= sh * 60 + sm && p.minutesOfDay < eh * 60 + em); break; }
        case 'time.hour': out[f] = localParts(nowMs, tz).hour; break;
        case 'time.weekday': out[f] = localParts(nowMs, tz).weekday; break;
        case 'previous_call.outcome': out[f] = c.customer ? services.calls.lastOutcomeFor(c.businessId, c.customer.id, c.callIds ?? []) : null; break;
        case 'run.call_attempts': out[f] = c.state?.calls ?? 0; break;
        case 'run.retries': out[f] = c.state ? Object.values(c.state.retries ?? {}).reduce((a, b) => a + b, 0) : 0; break;
        case 'run.last_key': out[f] = c.state?.lastKey ?? null; break;
        case 'agents.available_count': out[f] = services.agents.counts(c.businessId).available; break;
        default: out[f] = f.startsWith('event.') ? eventValue(c.event, f) : null;
      }
    }
    return out;
  };
}

/**
 * The next time a schedule trigger fires after `afterMs`, or null when it never will again. Daily and weekly times are wall-clock times in the
 * business time zone; a one-off date and time that has passed returns null.
 */
export function nextScheduleMs(trigger, timeZone, afterMs) {
  if (trigger.mode === 'once') {
    const [d, t] = String(trigger.at).split('T'); const [y, mo, da] = d.split('-').map(Number); const [h, mi] = t.split(':').map(Number);
    const ms = zonedTimeToUtcMs(y, mo, da, h, mi, timeZone);
    return ms > afterMs ? ms : null;
  }
  const [h, mi] = String(trigger.time).split(':').map(Number);
  for (let i = 0; i <= 8; i += 1) {
    const p = localParts(afterMs + i * 86_400_000, timeZone);
    const ms = zonedTimeToUtcMs(p.year, p.month, p.day, h, mi, timeZone);
    if (ms > afterMs && (trigger.mode === 'daily' || (trigger.days ?? []).includes(localParts(ms, timeZone).weekday))) return ms;
  }
  return null;
}
