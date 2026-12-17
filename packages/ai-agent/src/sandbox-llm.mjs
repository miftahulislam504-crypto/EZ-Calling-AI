// Sandbox language model. Deterministic: intent rules and Bangla answer templates. It does what a real model would do behind the same port
// (understand, respond, summarize) so the orchestrator, the guards and the evaluation run end to end with no network. It never invents a fact: it only
// words what the tools and approved articles it is given say.

import { estimateTokens, assertAdapter } from './ports.mjs';
import { INTENTS, understand as nluUnderstand } from './nlu.mjs';
import { LINES, STATUS_PHRASES, renderLine } from './platform-lines.mjs';
import { numberToWords } from './spoken-numbers.mjs';

const CATEGORY_OF = (intent) => INTENTS[intent]?.category ?? null;

/** What the model proposes for one utterance. The orchestrator validates every proposal; nothing here is trusted. */
function proposeToolCalls(intent, entities, utterance) {
  const orderRef = entities.orderRef ? { order_ref: String(entities.orderRef).slice(-24) } : {};
  switch (intent) {
    case 'delivery_status': return [{ name: 'get_delivery_status', args: orderRef }];
    case 'order_details': return [{ name: 'get_order_summary', args: orderRef }];
    case 'payment_status': return [{ name: 'get_payment_status', args: orderRef }];
    case 'callback_request': return [{ name: 'create_callback_request', args: { reason: 'customer_request', ...(entities.minutes ? { in_minutes: Math.max(15, entities.minutes) } : {}) } }];
    case 'human_request': return [{ name: 'request_human_transfer', args: { reason: 'customer_request' } }];
    case 'cancel_request': case 'refund_request': case 'address_change': return [{ name: 'create_support_ticket', args: { category: CATEGORY_OF(intent), summary: String(utterance).slice(0, 240) } }];
    case 'complaint': return [{ name: 'create_support_ticket', args: { category: 'complaint', summary: String(utterance).slice(0, 240) } }, { name: 'request_human_transfer', args: { reason: 'complaint' } }];
    default: return [];
  }
}

// What the conversation was about, in Bangla, for the summary a person reads. Intents like "thanks" say nothing about the topic and are left out.
const TOPIC_BN = { delivery_status: 'অর্ডারের অবস্থা', order_details: 'অর্ডারের বিবরণ', payment_status: 'পেমেন্ট', faq: 'নীতি বা সেবা সম্পর্কে প্রশ্ন', callback_request: 'পরে কল করার অনুরোধ', human_request: 'প্রতিনিধির সাথে কথা বলতে চাওয়া', cancel_request: 'অর্ডার বাতিলের অনুরোধ', refund_request: 'ফেরতের অনুরোধ', address_change: 'ঠিকানা পরিবর্তনের অনুরোধ', complaint: 'অভিযোগ', opt_out: 'আর কল না করার অনুরোধ' };

const itemsPhrase = (items) => items.map((i) => `${i.quantity}টি ${i.name}`).join(', ');

/**
 * Words the answer to one question from facts and approved articles.
 * facts: { order?: { number, status, items, total, currency }, payment?: { state, total, currency, amount, dueAt }, notFound?: true }
 * @param {{ intent: string, entities?: any, facts?: any, snippets?: any[] }} input
 */
function answer({ intent, facts = {}, snippets = [] }) {
  const o = facts.order;
  if (facts.notFound) return LINES.not_found;
  if (intent === 'delivery_status' && o) return `আপনার অর্ডার ${o.number}। এটি এখন ${STATUS_PHRASES[o.status] ?? 'প্রক্রিয়াধীন আছে'}।`;
  if (intent === 'order_details' && o) return `আপনার অর্ডার ${o.number}-এ আছে ${itemsPhrase(o.items)}। মোট ${o.total} ${o.currency === 'BDT' ? 'টাকা' : o.currency}।`;
  if (intent === 'payment_status' && o) {
    const p = facts.payment;
    if (!p || p.state === 'unknown') return LINES.no_payment_info;
    if (p.state === 'received') return `আপনার অর্ডার ${o.number}-এর ${p.amount ?? o.total} ${o.currency === 'BDT' ? 'টাকা' : o.currency} পেমেন্ট আমরা পেয়েছি।`;
    return `আপনার অর্ডার ${o.number}-এর মোট ${o.total} ${o.currency === 'BDT' ? 'টাকা' : o.currency}। পেমেন্টটি এখনও বাকি আছে।`;
  }
  if (intent === 'faq' && snippets.length) return snippets[0].text;
  if (intent === 'callback_request') return LINES.callback_ok;
  if (intent === 'complaint') return LINES.handoff_complaint;
  return LINES.clarify;
}

export function createSandboxLlm() {
  return assertAdapter({ kind: 'llm', adapter: {
    key: 'sandbox-llm', label: 'Sandbox language model (rules and templates)', sandbox: true, capabilities: { bangla: true, streaming: false, toolCalls: true, structuredOutput: true },
    async understand({ utterance, awaiting = null }) {
      const r = nluUnderstand(utterance, { awaiting });
      return { intent: r.intent, confidence: r.confidence, entities: r.entities, toolCalls: proposeToolCalls(r.intent, r.entities, utterance), usage: { llm: { inputTokens: estimateTokens(utterance) + 220, outputTokens: 40 } } };
    },
    /** @param {{ intent: string, entities?: any, facts?: any, snippets?: any[], goal?: string }} input */
    async respond({ intent, entities = {}, facts = {}, snippets = [] }) {
      const text = answer({ intent, entities, facts, snippets });
      return { text, usage: { llm: { inputTokens: 260 + snippets.reduce((n, s) => n + estimateTokens(s.text), 0), outputTokens: estimateTokens(text) } } };
    },
    async summarize({ turns = [], outcome = 'completed' }) {
      const intents = [...new Set(turns.filter((t) => t.speaker === 'customer' && t.intent && t.intent !== 'unknown').map((t) => t.intent))];
      const label = { completed: 'গ্রাহকের প্রশ্নের উত্তর দেওয়া হয়েছে', handoff: 'গ্রাহককে প্রতিনিধির কাছে পাঠানো হয়েছে', no_response: 'গ্রাহকের কাছ থেকে সাড়া পাওয়া যায়নি', unavailable: 'স্বয়ংক্রিয় সহকারী ব্যবহার করা যায়নি' }[outcome] ?? 'কথোপকথন শেষ হয়েছে';
      const topics = intents.map((i) => TOPIC_BN[i]).filter(Boolean).join(', ');
      const spoken = turns.filter((t) => t.speaker === 'customer').length;
      const text = `${label}। ${String(spoken).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d])} বার গ্রাহক কথা বলেছেন।${topics ? ` বিষয়: ${topics}।` : ''}`;
      return { text, usage: { llm: { inputTokens: 120 + turns.length * 30, outputTokens: estimateTokens(text) } } };
    },
  } });
}

export { renderLine, numberToWords };
