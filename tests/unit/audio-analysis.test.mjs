import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAudio } from '../../apps/api/src/modules/voice-studio/audio.mjs';
import { makeMp3, makeWav } from '../helpers/audio-fixtures.mjs';

const level = (r, id) => r.checks.find((c) => c.id === id)?.level;

test('a clean telephone WAV file passes every check', () => {
  const r = analyzeAudio(makeWav({ seconds: 2 }), 'audio/wav');
  assert.equal(r.ok, true);
  assert.equal(r.info.sampleRate, 8000); assert.equal(r.info.channels, 1); assert.equal(r.info.durationMs, 2000);
  assert.ok(!r.checks.some((c) => c.level !== 'ok'), JSON.stringify(r.checks));
});

test('quality problems are warnings; the file is still usable', () => {
  const stereo = analyzeAudio(makeWav({ channels: 2 }), 'audio/wav'); assert.equal(stereo.ok, true); assert.equal(level(stereo, 'channels'), 'warn');
  const odd = analyzeAudio(makeWav({ sampleRate: 44100 }), 'audio/wav'); assert.equal(level(odd, 'sample_rate'), 'warn');
  const quiet = analyzeAudio(makeWav({ amplitude: 0.01 }), 'audio/wav'); assert.equal(level(quiet, 'level'), 'warn');
  const silent = analyzeAudio(makeWav({ amplitude: 0 }), 'audio/wav'); assert.match(silent.checks.find((c) => c.id === 'level').message, /silent/i);
  const loud = analyzeAudio(makeWav({ amplitude: 1 }), 'audio/wav'); assert.equal(level(loud, 'level'), 'warn');
  const run = analyzeAudio(makeWav({ tailSilence: 0 }), 'audio/wav'); assert.equal(level(run, 'tail'), 'warn');
});

test('files that cannot be used are rejected with a reason', () => {
  assert.equal(analyzeAudio(makeWav({ seconds: 31, sampleRate: 8000 }), 'audio/wav').ok, false, 'longer than 30 seconds');
  assert.equal(analyzeAudio(makeWav({ seconds: 0.1 }), 'audio/wav').ok, false, 'too short');
  assert.equal(analyzeAudio(Buffer.from('not audio at all, just text'.repeat(5)), 'audio/wav').ok, false);
  assert.equal(analyzeAudio(Buffer.alloc(800_000), 'audio/wav').ok, false, 'too large');
  assert.equal(analyzeAudio(makeWav(), 'audio/ogg').ok, false, 'unsupported type');
  const float = makeWav(); float.writeUInt16LE(3, 20);
  assert.match(analyzeAudio(float, 'audio/wav').checks[0].message, /PCM/);
});

test('an MP3 is accepted from its first frame and its length is an estimate', () => {
  const r = analyzeAudio(makeMp3(), 'audio/mpeg');
  assert.equal(r.ok, true); assert.equal(r.info.sampleRate, 44100); assert.equal(r.info.estimated, true);
  assert.ok(r.info.durationMs > 900 && r.info.durationMs < 1500, String(r.info.durationMs));
  assert.equal(analyzeAudio(Buffer.alloc(500), 'audio/mpeg').ok, false);
});
