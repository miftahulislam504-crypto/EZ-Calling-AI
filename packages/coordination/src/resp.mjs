import net from 'node:net';
import tls from 'node:tls';

// A small Redis client for the commands the platform needs, written against the public RESP2 protocol so the platform
// has no dependency to install. One connection, replies in order. It reconnects on the next command after a failure.

export class RespError extends Error { constructor(message) { super(message); this.name = 'RespError'; } }

export function encodeCommand(args) {
  const chunks = [Buffer.from(`*${args.length}\r\n`)];
  for (const a of args) { const b = Buffer.from(String(a)); chunks.push(Buffer.from(`$${b.length}\r\n`), b, Buffer.from('\r\n')); }
  return Buffer.concat(chunks);
}

/** @returns {[any, number] | null} the value and the offset after it, or null when the buffer holds only part of a reply */
export function parseReply(buf, offset = 0) {
  if (offset >= buf.length) return null;
  const type = String.fromCharCode(buf[offset]);
  const lineEnd = buf.indexOf('\r\n', offset);
  if (lineEnd === -1) return null;
  const line = buf.toString('utf8', offset + 1, lineEnd);
  const next = lineEnd + 2;
  if (type === '+') return [line, next];
  if (type === '-') return [new RespError(line), next];
  if (type === ':') return [Number(line), next];
  if (type === '$') {
    const len = Number(line);
    if (len === -1) return [null, next];
    if (buf.length < next + len + 2) return null;
    return [buf.toString('utf8', next, next + len), next + len + 2];
  }
  if (type === '*') {
    const n = Number(line);
    if (n === -1) return [null, next];
    const items = [];
    let o = next;
    for (let i = 0; i < n; i += 1) { const r = parseReply(buf, o); if (!r) return null; items.push(r[0]); o = r[1]; }
    return [items, o];
  }
  throw new Error(`unexpected reply type ${type}`);
}

/** @param {{ url: string, connectTimeoutMs?: number, commandTimeoutMs?: number }} options */
export function createRespClient({ url, connectTimeoutMs = 2000, commandTimeoutMs = 2000 }) {
  const target = new URL(url);
  const secure = target.protocol === 'rediss:';
  let socket = null;
  let connecting = null;
  let buffer = Buffer.alloc(0);
  let closed = false;
  const pending = [];

  function fail(error) {
    const waiting = pending.splice(0);
    for (const p of waiting) { clearTimeout(p.timer); p.reject(error); }
    const s = socket; socket = null; buffer = Buffer.alloc(0);
    s?.destroy();
  }

  function onData(chunk) {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      let parsed;
      try { parsed = parseReply(buffer, 0); } catch (error) { fail(error); return; }
      if (!parsed) return;
      buffer = buffer.subarray(parsed[1]);
      const p = pending.shift();
      if (!p) continue;
      clearTimeout(p.timer);
      if (parsed[0] instanceof RespError) p.reject(parsed[0]); else p.resolve(parsed[0]);
    }
  }

  function send(args) {
    return new Promise((resolve, reject) => {
      if (!socket) { reject(new Error('redis connection is closed')); return; }
      const entry = { resolve, reject, timer: setTimeout(() => fail(new Error('redis command timed out')), commandTimeoutMs) };
      pending.push(entry);
      socket.write(encodeCommand(args), (error) => { if (error) fail(error); });
    });
  }

  async function open() {
    await new Promise((resolve, reject) => {
      const port = Number(target.port || 6379);
      const host = target.hostname;
      const s = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
      const timer = setTimeout(() => { s.destroy(); reject(new Error('redis connect timed out')); }, connectTimeoutMs);
      s.once(secure ? 'secureConnect' : 'connect', () => { clearTimeout(timer); socket = s; resolve(undefined); });
      s.once('error', (error) => { clearTimeout(timer); reject(error); });
      s.on('data', onData);
      s.on('close', () => { if (socket === s) fail(new Error('redis connection closed')); });
      s.on('error', () => { /* surfaced by the pending command or the next connect */ });
    });
    if (target.password) await send(target.username ? ['AUTH', decodeURIComponent(target.username), decodeURIComponent(target.password)] : ['AUTH', decodeURIComponent(target.password)]);
    const db = target.pathname.replace('/', '');
    if (db) await send(['SELECT', db]);
  }

  return {
    /** @param {(string | number)[]} args */
    async command(args) {
      if (closed) throw new Error('redis client is closed');
      if (!socket) {
        connecting ??= open().finally(() => { connecting = null; });
        await connecting;
      }
      return send(args);
    },
    async close() { closed = true; const s = socket; fail(new Error('redis client is closed')); s?.destroy(); },
  };
}
