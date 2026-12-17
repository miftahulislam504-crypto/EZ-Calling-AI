import { AUDIO_LIMITS } from '../../common/platform.mjs';

// Audio file analysis for uploaded prompts (plan section 4.6: prompt duration and quality checks). WAV (PCM) is analysed fully; MP3 by its first frame.

const MPEG1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const db = (x) => (x <= 0 ? -120 : 20 * Math.log10(x));

function analyzeWav(buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return { error: 'The file is not a valid WAV file' };
  let pos = 12; let fmt = null; let data = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4); const size = buf.readUInt32LE(pos + 4); const body = pos + 8;
    if (id === 'fmt ' && size >= 16) fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), sampleRate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    if (id === 'data') { data = { start: body, length: Math.min(size, buf.length - body) }; break; }
    pos = body + size + (size % 2);
  }
  if (!fmt || !data) return { error: 'The WAV file has no readable audio data' };
  if (![1, 0xfffe].includes(fmt.format)) return { error: 'Only uncompressed PCM WAV is supported. Export as 16-bit PCM or upload an MP3' };
  if (!fmt.channels || !fmt.sampleRate || !fmt.bits) return { error: 'The WAV header is damaged' };
  const bytesPerFrame = fmt.channels * (fmt.bits / 8);
  const frames = Math.floor(data.length / bytesPerFrame);
  const info = { sampleRate: fmt.sampleRate, channels: fmt.channels, bits: fmt.bits, durationMs: Math.round((frames / fmt.sampleRate) * 1000) };
  if (fmt.bits === 16 && frames > 0) {
    let peak = 0; let sum = 0; let clipped = 0; let tailSum = 0; let tailCount = 0;
    const tailFrom = Math.max(0, frames - Math.floor(fmt.sampleRate * 0.4));
    for (let f = 0; f < frames; f += 1) {
      const sample = Math.abs(buf.readInt16LE(data.start + f * bytesPerFrame)) / 32768;
      if (sample > peak) peak = sample;
      if (sample >= 0.999) clipped += 1;
      sum += sample * sample;
      if (f >= tailFrom) { tailSum += sample * sample; tailCount += 1; }
    }
    info.peakDb = Math.round(db(peak) * 10) / 10; info.rmsDb = Math.round(db(Math.sqrt(sum / frames)) * 10) / 10;
    info.clippedShare = clipped / frames; info.tailRmsDb = tailCount ? Math.round(db(Math.sqrt(tailSum / tailCount)) * 10) / 10 : -120;
  }
  return { info };
}

function analyzeMp3(buf) {
  let pos = 0;
  if (buf.toString('ascii', 0, 3) === 'ID3' && buf.length > 10) pos = 10 + ((buf[6] & 0x7f) << 21 | (buf[7] & 0x7f) << 14 | (buf[8] & 0x7f) << 7 | (buf[9] & 0x7f));
  for (; pos + 4 < Math.min(buf.length, pos + 4096); pos += 1) {
    if (buf[pos] === 0xff && (buf[pos + 1] & 0xe0) === 0xe0) {
      const version = (buf[pos + 1] >> 3) & 3; const layer = (buf[pos + 1] >> 1) & 3; const bitrateIdx = buf[pos + 2] >> 4; const rateIdx = (buf[pos + 2] >> 2) & 3;
      if (version === 1 || layer !== 1 || bitrateIdx === 0 || bitrateIdx === 15 || rateIdx === 3) continue;
      const kbps = (version === 3 ? MPEG1_L3 : MPEG2_L3)[bitrateIdx]; const sampleRate = RATES[version][rateIdx];
      return { info: { sampleRate, channels: ((buf[pos + 3] >> 6) & 3) === 3 ? 1 : 2, bits: null, durationMs: Math.round(((buf.length - pos) * 8) / kbps), bitrateKbps: kbps, estimated: true } };
    }
  }
  return { error: 'The file is not a valid MP3 file' };
}

/**
 * @param {Buffer} buffer @param {string} contentType
 * @returns {{ ok: boolean, info?: any, checks: Array<{ id: string, level: 'ok' | 'warn' | 'fail', message: string }> }}
 */
export function analyzeAudio(buffer, contentType) {
  const checks = [];
  const add = (id, level, message) => checks.push({ id, level, message });
  if (!AUDIO_LIMITS.types.includes(contentType)) { add('type', 'fail', 'Upload a WAV (audio/wav) or MP3 (audio/mpeg) file'); return { ok: false, checks }; }
  if (buffer.length > AUDIO_LIMITS.maxBytes) { add('size', 'fail', `The file is larger than ${Math.round(AUDIO_LIMITS.maxBytes / 1000)} KB`); return { ok: false, checks }; }
  const result = contentType === 'audio/wav' ? analyzeWav(buffer) : analyzeMp3(buffer);
  if (result.error) { add('format', 'fail', result.error); return { ok: false, checks }; }
  const { info } = result;
  add('format', 'ok', contentType === 'audio/wav' ? 'Valid WAV file' : 'Valid MP3 file');
  const seconds = info.durationMs / 1000;
  if (seconds > AUDIO_LIMITS.maxSeconds) add('duration', 'fail', `Too long (${seconds.toFixed(1)} s). Prompts must be at most ${AUDIO_LIMITS.maxSeconds} seconds`);
  else if (seconds < 0.3) add('duration', 'fail', 'Too short to be a prompt');
  else add('duration', 'ok', `${seconds.toFixed(1)} seconds`);
  if (!AUDIO_LIMITS.recommendedSampleRates.includes(info.sampleRate)) add('sample_rate', 'warn', `Sample rate ${info.sampleRate} Hz. Telephone audio is normally 8000 or 16000 Hz; the provider may convert it`);
  else add('sample_rate', 'ok', `${info.sampleRate} Hz`);
  if (info.channels > 1) add('channels', 'warn', 'Stereo file. Mono is recommended for telephone calls');
  if (contentType === 'audio/wav' && info.bits !== 16) add('bit_depth', 'warn', `${info.bits}-bit audio. Level checks need 16-bit PCM`);
  if (info.peakDb !== undefined) {
    if (info.rmsDb < -45) add('level', 'warn', 'Almost silent. Check that the recording is not empty');
    else if (info.peakDb < -30) add('level', 'warn', `Very quiet (peak ${info.peakDb} dB). Raise the volume`);
    else if (info.clippedShare > 0.001) add('level', 'warn', 'The sound is distorted (clipping). Record again at a lower volume');
    else add('level', 'ok', `Peak ${info.peakDb} dB`);
    if (info.tailRmsDb > -40) add('tail', 'warn', 'No short silence at the end. Leave about half a second so the next prompt does not run on');
  }
  return { ok: !checks.some((c) => c.level === 'fail'), info, checks };
}
