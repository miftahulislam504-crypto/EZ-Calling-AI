// Plan 4.7, advanced IVR: multi-level menu, language selection, keypad validation, timeout and retry branches, business routing,
// callback request and an emergency route. All of it is built from the ordinary boxes; nothing here is special code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';

const N = (id, type, config, x = 0, y = 0) => ({ id, type, label: id, config, position: { x, y } });
const E = (from, handle, to) => ({ from, handle, to });

/** Language choice, then a main menu, then a second menu. Key 3 on the main menu is the emergency route to an agent. */
const ivr = (d) => {
  d.nodes = [
    N('start', 'trigger', { trigger: 'api_event', eventType: 'order.created' }),
    N('dial', 'place_call', { greeting: '', spokenName: '', callerId: '', providerAccountId: '', phoneField: '' }),
    N('intro', 'voice_prompt', { text: '{greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি।' }),
    N('lang', 'dtmf_input', { prompt: 'বাংলায় শুনতে এক চাপুন। ইংরেজি ভাষী প্রতিনিধির সাথে কথা বলতে দুই চাপুন।', keys: [{ digit: '1', label: 'Bangla' }, { digit: '2', label: 'English agent' }], maxRepeats: 1, timeoutSeconds: 8 }),
    N('menu', 'dtmf_input', { prompt: 'অর্ডার সম্পর্কে জানতে এক চাপুন। পেমেন্ট সম্পর্কে জানতে দুই চাপুন। জরুরি সমস্যায় তিন চাপুন।', keys: [{ digit: '1', label: 'Order' }, { digit: '2', label: 'Payment' }, { digit: '3', label: 'Urgent' }], maxRepeats: 1, timeoutSeconds: 8 }),
    N('sub', 'dtmf_input', { prompt: 'অর্ডারের অবস্থা জানতে এক চাপুন। পরিবর্তনের অনুরোধ করতে দুই চাপুন।', keys: [{ digit: '1', label: 'Status' }, { digit: '2', label: 'Change' }], maxRepeats: 1, timeoutSeconds: 8 }),
    N('said_status', 'voice_prompt', { text: 'আপনার অর্ডারটি প্রক্রিয়াধীন আছে। ধন্যবাদ।' }),
    N('hangup_status', 'end_call', { goodbye: '' }),
    N('done_status', 'end', { outcome: 'order_info_given' }),
    N('said_pay', 'voice_prompt', { text: 'পেমেন্ট সংক্রান্ত তথ্য আমাদের প্রতিনিধি আপনাকে জানাবেন।' }),
    N('hangup_pay', 'end_call', { goodbye: '' }),
    N('done_pay', 'end', { outcome: 'payment_info_given' }),
    N('agent', 'agent_transfer', { announce: 'অনুগ্রহ করে অপেক্ষা করুন। আপনাকে প্রতিনিধির সাথে সংযুক্ত করা হচ্ছে।', transferNumber: '' }),
    N('done_agent', 'end', { outcome: 'agent_transferred' }),
    N('said_busy', 'voice_prompt', { text: 'দুঃখিত, এখন কোনো প্রতিনিধি নেই। আমরা শীঘ্রই কল করব।' }),
    N('hangup_busy', 'end_call', { goodbye: '' }),
    N('later', 'schedule_callback', { dueMinutes: 30 }),
    N('done_later', 'end', { outcome: 'agent_callback' }),
    N('said_none', 'voice_prompt', { text: 'আমরা কোনো সংখ্যা পাইনি। একজন প্রতিনিধি আপনাকে কল করবেন।' }),
    N('hangup_none', 'end_call', { goodbye: '' }),
    N('ask_back', 'schedule_callback', { dueMinutes: 15 }),
    N('done_none', 'end', { outcome: 'callback_requested' }),
    N('done_unreached', 'end', { outcome: 'unreached' }),
  ];
  d.edges = [
    E('start', 'next', 'dial'), E('dial', 'answered', 'intro'), E('intro', 'next', 'lang'),
    E('dial', 'no_answer', 'done_unreached'), E('dial', 'busy', 'done_unreached'), E('dial', 'failed', 'done_unreached'),
    E('lang', 'key_1', 'menu'), E('lang', 'key_2', 'agent'), E('lang', 'no_valid_input', 'said_none'),
    E('menu', 'key_1', 'sub'), E('menu', 'key_2', 'said_pay'), E('menu', 'key_3', 'agent'),
    E('sub', 'key_1', 'said_status'), E('sub', 'key_2', 'agent'),
    E('said_status', 'next', 'hangup_status'), E('hangup_status', 'next', 'done_status'),
    E('said_pay', 'next', 'hangup_pay'), E('hangup_pay', 'next', 'done_pay'),
    E('agent', 'connected', 'done_agent'), E('agent', 'failed', 'said_busy'),
    E('said_busy', 'next', 'hangup_busy'), E('hangup_busy', 'next', 'later'), E('later', 'next', 'done_later'),
    E('said_none', 'next', 'hangup_none'), E('hangup_none', 'next', 'ask_back'), E('ask_back', 'next', 'done_none'),
  ];
};

test('an advanced IVR passes the publish checks: every key, every timeout branch and every box is reached', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const { id } = await w.create('order_confirmation', { name: 'Advanced IVR', mutate: ivr, activate: false });
    const checks = await w.call('post', `/workflows/${id}/checks`);
    assert.equal(checks.json.ok, true, checks.text);
  } finally { await t.close(); }
});

test('the simulator walks each branch of the IVR: language, two menu levels, emergency route, urgent agent and timeouts', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const made = await w.call('post', '/workflows', { name: 'Advanced IVR sim', environment: 'test', templateKey: 'order_confirmation' });
    const id = made.json.workflow.id;
    const loaded = (await w.call('get', `/workflows/${id}`)).json; const definition = structuredClone(loaded.definition); ivr(definition);
    assert.equal((await w.call('put', `/workflows/${id}/draft`, { revision: loaded.workflow.draftRevision, definition })).status, 200);
    const run = async (keys, extra = {}) => (await w.call('post', `/workflows/${id}/simulate`, { scenario: { calls: [{ result: 'answered', keys, ...extra }] } })).json.run;
    assert.equal((await run(['1', '1', '1'])).outcome, 'order_info_given', 'Bangla, orders, status');
    assert.equal((await run(['1', '2'])).outcome, 'payment_info_given', 'Bangla, payments');
    assert.equal((await run(['2'])).outcome, 'agent_transferred', 'English speaking agent chosen on the language menu');
    assert.equal((await run(['1', '3'])).outcome, 'agent_transferred', 'the emergency key on the main menu goes straight to an agent');
    assert.equal((await run(['1', '1', '2'])).outcome, 'agent_transferred', 'change request on the second level goes to an agent');
    assert.equal((await run(['1', '3'], { transfer: 'failed' })).outcome, 'agent_callback', 'nobody can take the emergency call, so a callback is scheduled');
    assert.equal((await run(['timeout', 'timeout'])).outcome, 'callback_requested', 'no key twice on the first menu (the prompt is repeated once) ends in a callback request');
    assert.equal((await run(['1', 'timeout', 'timeout'])).outcome, 'no_response', 'a silent main menu with no timeout branch ends as no response');
    assert.equal((await run(['hangup'])).outcome, 'dropped', 'a customer who hangs up on the first menu is recorded as dropped');
    assert.equal((await run(['1', 'hangup'])).outcome, 'dropped', 'and on the second menu');
  } finally { await t.close(); }
});

test('a real run of the IVR follows the keys through two menu levels, and a wrong key twice leaves a callback', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('order_confirmation', { name: 'Advanced IVR live', mutate: ivr });
    await w.place(1); await w.drive(12);
    const deep = w.runs()[0];
    assert.equal(deep.status, 'COMPLETED'); assert.equal(deep.outcome, 'order_info_given');
    const path = w.handlesOf(deep.id);
    for (const expected of ['lang:key_1', 'menu:key_1', 'sub:key_1']) assert.ok(path.includes(expected), `${expected} in ${path}`);

    await w.place(6); await w.drive(12);
    const wrong = w.runs().find((r) => r.id !== deep.id);
    assert.equal(wrong.status, 'COMPLETED'); assert.equal(wrong.outcome, 'callback_requested');
    assert.ok(w.handlesOf(wrong.id).includes('lang:no_valid_input'));
    const callbacks = await w.call('get', '/callbacks');
    assert.ok(callbacks.json.items.length >= 1, 'the callback request is on the callback list');
  } finally { await t.close(); }
});

test('a real run reaches an agent from the language menu', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('order_confirmation', { name: 'Advanced IVR agent', mutate: ivr });
    await w.place(2); await w.drive(12);
    const run = w.runs()[0];
    assert.equal(run.outcome, 'agent_transferred');
    assert.ok(w.handlesOf(run.id).includes('lang:key_2'));
  } finally { await t.close(); }
});
