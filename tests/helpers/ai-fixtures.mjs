import assert from 'node:assert/strict';
import { phoneFor, startVoiceApp } from './voice-fixtures.mjs';
import { setupWorkflows } from './workflow-fixtures.mjs';

export { phoneFor, startVoiceApp };

/** The spoken last four digits of the order numbers the fixtures create (ORD-2000n): "শূন্য শূন্য শূন্য এক" is 0001, "শূন্য শূন্য শূন্য দুই" is 0002. */
export const ORDER_TAIL = { 1: 'শূন্য শূন্য শূন্য এক', 2: 'শূন্য শূন্য শূন্য দুই', 3: 'শূন্য শূন্য শূন্য তিন', 4: 'শূন্য শূন্য শূন্য চার', 5: 'শূন্য শূন্য শূন্য পাঁচ', 6: 'শূন্য শূন্য শূন্য ছয়' };

/**
 * A workspace with a sandbox provider, the assistant switched on in the test environment and the "order confirmation with AI assistant" workflow live.
 * `speak(lines)` sets what the simulated customer says; `run(lines)` places an order, lets the call happen and returns what came of it.
 */
export async function setupAi(t, { enable = true, template = 'ai_order_confirmation', digit = 1, mutate = null } = {}) {
  const w = await setupWorkflows(t);
  const ai = t.services.aiAgent;
  if (enable) { const on = await w.call('post', '/ai/agent/enable', { environment: 'test' }); assert.equal(on.status, 200, on.text); }
  const wf = template ? await w.create(template, { name: 'AI confirmation', mutate }) : null;
  const article = async (title, body, { approve = true, keywords = [] } = {}) => {
    const made = await w.call('post', '/ai/knowledge', { environment: 'test', title, body, keywords });
    assert.equal(made.status, 201, made.text);
    if (approve) { const ok = await w.call('post', `/ai/knowledge/${made.json.article.id}/approve`); assert.equal(ok.status, 200, ok.text); }
    return made.json.article;
  };
  const conversations = () => ai.conversations.list(w.businessId, { environment: 'test' }).items;
  const turnsOf = (id) => t.app.core.db.table('ai_turns').find((x) => x.conversation_id === id).sort((a, b) => a.seq - b.seq);
  const toolsOf = (id) => t.app.core.db.table('ai_tool_calls').find((x) => x.conversation_id === id).sort((a, b) => a.created_at.localeCompare(b.created_at));
  /** Place an order for the given sandbox digit, let the workflow wait out its delay, run the call. */
  const run = async (lines, { phoneDigit = digit, rounds = 16 } = {}) => {
    w.sandbox().scriptSpeech(phoneFor(phoneDigit), lines);
    const placed = await w.place(phoneDigit);
    await w.advance(61); await w.drive(rounds);
    const conv = conversations()[0] ?? null;
    return { placed, run: w.runs()[0], conv, turns: conv ? turnsOf(conv.id) : [], tools: conv ? toolsOf(conv.id) : [], order: t.services.orders.get(w.businessId, placed.internalId) };
  };
  const agentSaid = (r) => r.turns.filter((x) => x.speaker === 'agent').map((x) => x.text ?? '').join(' | ');
  return { ...w, ai, wf, article, conversations, turnsOf, toolsOf, run, agentSaid, patchAgent: (patch, environment = 'test') => w.call('patch', '/ai/agent', { environment, patch }) };
}
