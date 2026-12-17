import test from 'node:test';
import assert from 'node:assert/strict';
import { createOwner, startTestApp } from '../helpers/test-app.mjs';
import { makeMp3, makeWav } from '../helpers/audio-fixtures.mjs';
import { mfaOff, setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

const upload = (v, wav, name = 'Menu recording', contentType = 'audio/wav') => v.owner.client.post(`/businesses/${v.businessId}/voice/audio`, { name, contentType, data: wav.toString('base64') });

test('the prompt library starts with the built-in Bangla wording as published version 1 of every prompt', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const r = await v.owner.client.get(`/businesses/${v.businessId}/voice/prompts`);
    assert.equal(r.status, 200);
    const keys = r.json.items.map((i) => i.key);
    for (const key of ['intro', 'order_summary', 'menu', 'confirmed', 'transfer', 'transfer_failed', 'cancellation_received', 'invalid_input', 'no_input', 'goodbye', 'fallback']) assert.ok(keys.includes(key), key);
    for (const item of r.json.items) { assert.equal(item.published.version, 1); assert.equal(item.published.mode, 'tts'); assert.match(item.published.text, /[\u0980-\u09FF]/u, `${item.key} is Bangla`); }
  } finally { await t.close(); }
});

test('a new version is a draft until published, and publishing replaces the old one', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const draft = await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts`, { slot: 'goodbye', text: 'ধন্যবাদ, আবার কথা হবে।', note: 'Warmer' });
    assert.equal(draft.status, 201); assert.equal(draft.json.prompt.version, 2); assert.equal(draft.json.prompt.status, 'draft');
    let list = (await v.owner.client.get(`/businesses/${v.businessId}/voice/prompts`)).json.items.find((i) => i.key === 'goodbye');
    assert.equal(list.published.version, 1, 'a draft is not used by calls');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts/${draft.json.prompt.id}/publish`, {})).status, 200);
    list = (await v.owner.client.get(`/businesses/${v.businessId}/voice/prompts`)).json.items.find((i) => i.key === 'goodbye');
    assert.equal(list.published.version, 2); assert.equal(list.versions.find((x) => x.version === 1).status, 'archived');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts/${draft.json.prompt.id}/publish`, {})).status, 409);
  } finally { await t.close(); }
});

test('a prompt may only use the variables that exist for it', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const bad = await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts`, { slot: 'menu', text: 'Press 1 for order {order_number}' });
    assert.equal(bad.status, 422); assert.match(JSON.stringify(bad.json), /not available in this prompt/);
    const typo = await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts`, { slot: 'intro', text: 'Hello {business_name' });
    assert.equal(typo.status, 422);
  } finally { await t.close(); }
});

test('a preview shows what will be spoken, with sample values and the pronunciation dictionary applied', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.post(`/businesses/${v.businessId}/voice/pronunciations`, { term: 'Acme Store', spoken: 'অ্যাকমি স্টোর' });
    const r = await v.owner.client.post(`/businesses/${v.businessId}/voice/preview`, { slot: 'intro', text: '{greeting}। আমরা {business_name} থেকে কল করছি। অর্ডার {order_number}।' });
    assert.equal(r.status, 200); assert.match(r.json.text, /অ্যাকমি স্টোর/u); assert.match(r.json.text, /এক, শূন্য, শূন্য, শূন্য, এক/u); assert.deepEqual(r.json.missing, []);
    const list = await v.owner.client.get(`/businesses/${v.businessId}/voice/pronunciations`);
    assert.equal(list.json.items[0].term, 'acme store');
    assert.equal((await v.owner.client.delete(`/businesses/${v.businessId}/voice/pronunciations/${list.json.items[0].id}`)).status, 200);
    assert.equal((await v.owner.client.get(`/businesses/${v.businessId}/voice/pronunciations`)).json.items.length, 0);
  } finally { await t.close(); }
});

test('a recording is checked on upload: good files keep their checks, unusable files are refused', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const ok = await upload(v, makeWav({ seconds: 2 }));
    assert.equal(ok.status, 201, ok.text); assert.equal(ok.json.audio.durationMs, 2000); assert.equal(ok.json.audio.sampleRate, 8000);
    const quiet = await upload(v, makeWav({ amplitude: 0.01 }), 'Quiet');
    assert.equal(quiet.status, 201); assert.ok(quiet.json.audio.checks.some((c) => c.level === 'warn'), 'quality problems are shown, not hidden');
    assert.equal((await upload(v, makeWav({ seconds: 31 }), 'Long')).status, 422);
    assert.equal((await upload(v, Buffer.from('this is not audio '.repeat(8)), 'Fake')).status, 422);
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/voice/audio`, { name: 'x', contentType: 'audio/ogg', data: 'AAAAAAAAAAAAAAAAAAAA' })).status, 422);
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/voice/audio`, { name: 'x', contentType: 'audio/wav', data: '!!!not base64 at all!!!' })).status, 422);
    const mp3 = await upload(v, makeMp3(), 'MP3 prompt', 'audio/mpeg');
    assert.equal(mp3.status, 201);
    const list = await v.owner.client.get(`/businesses/${v.businessId}/voice/audio`);
    assert.equal(list.json.items.length, 3);
  } finally { await t.close(); }
});

test('only prompts without order details can be recordings, and the call plays them through a short-lived private link', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const asset = (await upload(v, makeWav({ seconds: 3 }))).json.audio;
    const dynamic = await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts`, { slot: 'order_summary', text: 'আপনি {item_summary} অর্ডার করেছেন।', mode: 'audio', audioAssetId: asset.id });
    assert.equal(dynamic.status, 422); assert.match(JSON.stringify(dynamic.json), /text-to-speech/);
    const draft = await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts`, { slot: 'goodbye', text: 'ধন্যবাদ। ভালো থাকবেন।', mode: 'audio', audioAssetId: asset.id });
    assert.equal(draft.status, 201, draft.text);
    await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts/${draft.json.prompt.id}/publish`, {});
    assert.equal((await v.owner.client.delete(`/businesses/${v.businessId}/voice/audio/${asset.id}`)).status, 409, 'a recording in use cannot be deleted');
    await v.place(1);
    await v.advance(61);
    const row = t.app.core.db.table('call_events').find((e) => e.trigger === 'dtmf.collected')[0];
    const play = row.response.instructions.find((i) => i.type === 'play');
    assert.ok(play, 'the goodbye is a recording'); assert.match(play.url, /\/api\/v1\/media\/audio\/.+\?exp=\d+&sig=[0-9a-f]{64}$/);
    assert.ok(row.response.instructions.some((i) => i.type === 'say'), 'the confirmation sentence is still spoken');
    // the link works now ...
    const path = play.url.replace(/^https?:\/\/[^/]+/, '');
    const ok = await fetch(`${t.base}${path}`);
    assert.equal(ok.status, 200); assert.equal(ok.headers.get('content-type'), 'audio/wav'); assert.equal(Buffer.from(await ok.arrayBuffer()).length, makeWav({ seconds: 3 }).length);
    // ... and not when changed, forged, expired, or for another file
    assert.equal((await fetch(`${t.base}${path.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'))}`)).status, 404, 'a changed signature');
    assert.equal((await fetch(`${t.base}${path.replace(/exp=\d+/, 'exp=1')}`)).status, 404);
    assert.equal((await fetch(`${t.base}/api/v1/media/audio/${asset.id}`)).status, 422, 'no link, no file');
    t.clock.advance(11 * 60_000);
    assert.equal((await fetch(`${t.base}${path}`)).status, 404, 'expired after ten minutes');
  } finally { await t.close(); }
});

test('recordings stay in their own workspace', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const a = await createOwner(t, 'a@example.com', { workspace: 'Alpha' });
    const b = await createOwner(t, 'b@example.com', { workspace: 'Beta' });
    const up = await a.client.post(`/businesses/${a.businessId}/voice/audio`, { name: 'Mine', contentType: 'audio/wav', data: makeWav().toString('base64') });
    assert.equal(up.status, 201);
    assert.equal((await b.client.get(`/businesses/${b.businessId}/voice/audio/${up.json.audio.id}/content`)).status, 404);
    assert.equal((await b.client.get(`/businesses/${b.businessId}/voice/audio`)).json.items.length, 0);
    assert.equal((await b.client.get(`/businesses/${a.businessId}/voice/audio`)).status, 404, 'another workspace does not even show that it exists');
    const draft = await b.client.post(`/businesses/${b.businessId}/voice/prompts`, { slot: 'goodbye', text: 'ধন্যবাদ।', mode: 'audio', audioAssetId: up.json.audio.id });
    assert.equal(draft.status, 422, 'cannot use another workspace recording');
  } finally { await t.close(); }
});

test('without text-to-speech and without a recording, a dynamic prompt falls back to the static message and the call is flagged', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    v.sandbox().setAutoplay(true);
    await t.app.core.db.transaction(async () => t.app.core.db.table('provider_accounts').update(v.account.id, { capabilities: { ...t.services.providers.getById(v.account.id).capabilities, supportsTts: false } }));
    // a recorded fallback so something can be played
    const asset = (await upload(v, makeWav({ seconds: 2 }), 'Fallback')).json.audio;
    const draft = await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts`, { slot: 'fallback', text: 'অনুগ্রহ করে কাস্টমার কেয়ারে যোগাযোগ করুন।', mode: 'audio', audioAssetId: asset.id });
    await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts/${draft.json.prompt.id}/publish`, {});
    await v.place(1);
    await v.advance(61);
    const call = v.calls()[0];
    assert.equal(call.status, 'FAILED'); assert.equal(call.finalOutcome, 'fallback_played'); assert.equal(call.reviewReason, 'audio_unavailable');
    const answered = t.app.core.db.table('call_events').find((e) => e.trigger === 'call.answered')[0];
    assert.deepEqual(answered.response.instructions.map((i) => i.type), ['play', 'hangup']);
    assert.ok((await v.owner.client.get(`/businesses/${v.businessId}/dead-letters?status=open`)).json.items.some((d) => d.source === 'call'));
  } finally { await t.close(); }
});
