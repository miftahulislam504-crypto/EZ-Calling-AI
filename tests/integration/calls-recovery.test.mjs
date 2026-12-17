import test from 'node:test';
import assert from 'node:assert/strict';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const attempts = (t) => t.app.core.db.table('call_attempts').find(() => true);

test('two workers racing for the same job place one call: the claim is the lock', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    t.clock.advance(61 * 60_000);
    const job = t.app.core.db.table('call_jobs').find(() => true)[0];
    const results = await Promise.all([t.services.calls.execute(job.id), t.services.calls.execute(job.id), t.services.calls.execute(job.id)]);
    assert.equal(results.filter((r) => r.dialed).length, 1, 'only one of three runs dialed');
    await v.sandbox().idle(); await v.drive();
    assert.equal(attempts(t).length, 1); assert.equal(v.sandbox().calls().length, 1); assert.equal(v.calls()[0].finalOutcome, 'confirmed');
  } finally { await t.close(); }
});

test('repeated scheduler ticks at the same moment still place one call', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    t.clock.advance(61 * 60_000);
    await Promise.all([t.services.calls.tick(), t.services.calls.tick(), t.services.calls.tick()]);
    await t.app.core.queue.idle(); await v.drive();
    assert.equal(attempts(t).length, 1); assert.equal(v.sandbox().calls().length, 1);
  } finally { await t.close(); }
});

test('a worker that died right after claiming a call: the lease expires, the call goes back in the queue and is dialed once', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1);
    t.clock.advance(61 * 60_000);
    // simulate the crash: the job is claimed and the call is QUEUED, then nothing else happens
    await t.app.core.db.transaction(async () => {
      const job = t.app.core.db.table('call_jobs').find(() => true)[0]; const call = t.app.core.db.table('calls').find(() => true)[0];
      t.app.core.db.table('call_jobs').update(job.id, { status: 'claimed', claimed_by: 'worker-dead', claimed_at: new Date(t.clock.nowMs()).toISOString(), locked_until: new Date(t.clock.nowMs() + 120_000).toISOString() });
      t.app.core.db.table('calls').update(call.id, { status: 'QUEUED' });
    });
    await v.drive();
    assert.equal(attempts(t).length, 0, 'while the lease is valid nobody else takes the call');
    await v.advance(3);
    const call = v.calls()[0];
    assert.equal(call.finalOutcome, 'confirmed'); assert.equal(attempts(t).length, 1);
    assert.ok(v.detail(call.id).events.some((e) => e.detail?.reason === 'claim_expired'));
  } finally { await t.close(); }
});

test('a worker that died while dialing: the attempt is unknown, checked with the provider, and the customer is not called twice', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    v.sandbox().setAutoplay(false);
    await v.place(1);
    await v.advance(61); // dialed; the call exists at the provider and is ringing
    assert.equal(v.sandbox().calls().length, 1);
    // simulate a crash between the request and its answer: the platform never saw "accepted"
    await t.app.core.db.transaction(async () => {
      const job = t.app.core.db.table('call_jobs').find(() => true)[0]; const call = t.app.core.db.table('calls').find(() => true)[0]; const a = attempts(t)[0];
      t.app.core.db.table('call_jobs').update(job.id, { status: 'claimed', locked_until: new Date(t.clock.nowMs() - 1000).toISOString() });
      t.app.core.db.table('calls').update(call.id, { status: 'SUBMITTING', attempt_count: 0 });
      t.app.core.db.table('call_attempts').update(a.id, { submit_state: 'pending', provider_call_id: null, started_at: null });
    });
    await v.drive();
    assert.equal(attempts(t)[0].submit_state, 'accepted', 'the provider confirmed that the call exists');
    assert.equal(attempts(t).length, 1); assert.equal(v.sandbox().calls().length, 1, 'no second call was placed');
    assert.equal(v.calls()[0].attemptCount, 1);
  } finally { await t.close(); }
});

test('after a restart nothing is lost: waiting calls keep their time and are dialed when due', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(1); await v.place(4);
    const before = v.calls().map((c) => [c.id, c.scheduledFor]).sort();
    t.app.core.queue.clear?.();
    const after = v.calls().map((c) => [c.id, c.scheduledFor]).sort();
    assert.deepEqual(after, before, 'the schedule lives in the database, not in the queue');
    await v.advance(61);
    assert.equal(v.calls().filter((c) => c.attemptCount === 1).length, 2);
  } finally { await t.close(); }
});
