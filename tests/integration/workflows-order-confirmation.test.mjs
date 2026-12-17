import test from 'node:test';
import assert from 'node:assert/strict';
import { orderStatus, outboxEvents, outboxTypes } from '../helpers/voice-fixtures.mjs';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';

test('the order confirmation template waits 60 minutes, calls, and key 1 confirms the order', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    await w.create('order_confirmation');
    const placed = await w.place(1);
    await w.drive();
    const [started] = w.runs();
    assert.equal(started.status, 'WAITING'); assert.equal(started.trigger, 'api_event');
    assert.equal(orderStatus(t, w.businessId, started.orderId), 'PENDING', 'nothing happens to the order before the wait is over');
    assert.equal(w.calls().length, 0);
    await w.advance(61);
    const done = w.run(started.id);
    assert.equal(done.run.status, 'COMPLETED', JSON.stringify(done.steps.slice(-3)));
    assert.equal(done.run.outcome, 'confirmed');
    assert.equal(orderStatus(t, w.businessId, started.orderId), 'CONFIRMED');
    const [call] = w.calls();
    assert.equal(call.purpose, 'workflow_call'); assert.equal(call.status, 'COMPLETED'); assert.equal(call.attemptCount, 1);
    const finalEvent = outboxEvents(t, w.businessId, 'workflow.completed').map((e) => e.payload.data).find((d) => d.final);
    assert.equal(finalEvent.outcome, 'confirmed'); assert.equal(finalEvent.order_id, placed.orderId);
    assert.ok(outboxTypes(t, w.businessId).includes('order.confirmed'));
  } finally { await t.close(); }
});
