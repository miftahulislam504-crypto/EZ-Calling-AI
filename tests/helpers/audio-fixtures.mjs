/** Build a PCM WAV file in memory for tests. */
export function makeWav({ seconds = 1, sampleRate = 8000, channels = 1, amplitude = 0.5, tailSilence = 0.5, frequency = 440 } = {}) {
  const frames = Math.floor(seconds * sampleRate);
  const data = Buffer.alloc(frames * channels * 2);
  const silentFrom = frames - Math.floor(tailSilence * sampleRate);
  for (let f = 0; f < frames; f += 1) {
    const sample = f >= silentFrom ? 0 : Math.round(Math.sin((2 * Math.PI * frequency * f) / sampleRate) * amplitude * 32767);
    for (let c = 0; c < channels; c += 1) data.writeInt16LE(Math.max(-32768, Math.min(32767, sample)), (f * channels + c) * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8); header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(channels, 22); header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28); header.writeUInt16LE(channels * 2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** A minimal MPEG-1 Layer III file: valid frame headers at 64 kbps, 16 kHz would be MPEG-2; this one is 44.1 kHz. */
export function makeMp3({ frames = 40 } = {}) {
  const frame = Buffer.alloc(209); // 64 kbps at 44.1 kHz: 144 * 64000 / 44100 = 208.98
  frame[0] = 0xff; frame[1] = 0xfb; frame[2] = 0x40; frame[3] = 0x00;
  return Buffer.concat(Array.from({ length: frames }, () => frame));
}
