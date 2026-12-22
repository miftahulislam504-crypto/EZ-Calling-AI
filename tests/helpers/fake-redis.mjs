import net from 'node:net';
import { parseReply } from '../../packages/coordination/src/resp.mjs';
import { RELEASE_SCRIPT, RENEW_SCRIPT } from '../../packages/coordination/src/redis-driver.mjs';

/**
 * A stand-in for a Redis server that speaks RESP2 and implements only the commands the platform sends
 * (PING, AUTH, SELECT, INCR, GET, SET with NX and PX, DEL, PEXPIRE, PTTL, SCAN with MATCH, and the two known scripts).
 * It proves that the client encodes and parses the protocol and that the driver's logic is right for those commands.
 * It does NOT prove anything about a real Redis server (persistence, eviction, clustering, Lua semantics).
 * `now` is injectable so tests can move time without waiting.
 */
export async function startFakeRedis({ now = () => Date.now(), password } = {}) {
  const data = new Map(); // key -> { value, expiresAt }
  const sockets = new Set();
  const stats = { commands: 0, connections: 0 };
  let stalled = false;
  let server = null;
  let port = 0;

  const live = (key) => { const e = data.get(key); if (e && e.expiresAt !== null && e.expiresAt <= now()) { data.delete(key); return null; } return e ?? null; };
  const glob = (pattern) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);

  function run(args, state) {
    const [name, ...rest] = args;
    const cmd = String(name).toUpperCase();
    if (password && !state.authed && cmd !== 'AUTH') return { error: 'NOAUTH Authentication required.' };
    switch (cmd) {
      case 'PING': return { simple: 'PONG' };
      case 'AUTH': if (rest[rest.length - 1] !== password) return { error: 'WRONGPASS invalid username-password pair' }; state.authed = true; return { simple: 'OK' };
      case 'SELECT': return { simple: 'OK' };
      case 'INCR': { const e = live(rest[0]); const next = (e ? Number(e.value) : 0) + 1; data.set(rest[0], { value: String(next), expiresAt: e ? e.expiresAt : null }); return { int: next }; }
      case 'GET': { const e = live(rest[0]); return { bulk: e ? e.value : null }; }
      case 'SET': {
        const [key, value, ...flags] = rest;
        const upper = flags.map((f) => String(f).toUpperCase());
        if (upper.includes('NX') && live(key)) return { bulk: null };
        const px = upper.indexOf('PX');
        data.set(key, { value: String(value), expiresAt: px >= 0 ? now() + Number(flags[px + 1]) : null });
        return { simple: 'OK' };
      }
      case 'DEL': { let n = 0; for (const key of rest) if (live(key)) { data.delete(key); n += 1; } return { int: n }; }
      case 'PEXPIRE': { const e = live(rest[0]); if (!e) return { int: 0 }; e.expiresAt = now() + Number(rest[1]); return { int: 1 }; }
      case 'PTTL': { const e = live(rest[0]); if (!e) return { int: -2 }; return { int: e.expiresAt === null ? -1 : e.expiresAt - now() }; }
      case 'SCAN': {
        const matchAt = rest.findIndex((a) => String(a).toUpperCase() === 'MATCH');
        const re = glob(matchAt >= 0 ? rest[matchAt + 1] : '*');
        const keys = [...data.keys()].filter((key) => live(key) && re.test(key));
        return { array: [{ bulk: '0' }, { array: keys.map((key) => ({ bulk: key })) }] };
      }
      case 'EVAL': {
        const [script, , key, owner, ttl] = rest;
        const e = live(key);
        const mine = e && e.value === String(owner);
        if (script === RENEW_SCRIPT) { if (!mine) return { int: 0 }; e.expiresAt = now() + Number(ttl); return { int: 1 }; }
        if (script === RELEASE_SCRIPT) { if (!mine) return { int: 0 }; data.delete(key); return { int: 1 }; }
        return { error: 'ERR this stand-in only knows the two platform scripts' };
      }
      default: return { error: `ERR unknown command '${cmd}'` };
    }
  }

  const write = (socket, r) => {
    const enc = (x) => (x.simple !== undefined ? `+${x.simple}\r\n` : x.error !== undefined ? `-${x.error}\r\n` : x.int !== undefined ? `:${x.int}\r\n`
      : x.array ? `*${x.array.length}\r\n${x.array.map(enc).join('')}` : x.bulk === null ? '$-1\r\n' : `$${Buffer.byteLength(x.bulk)}\r\n${x.bulk}\r\n`);
    socket.write(enc(r));
  };

  const listen = (wantedPort = 0) => new Promise((resolve) => {
    server = net.createServer((socket) => {
      sockets.add(socket); stats.connections += 1;
      const state = { authed: false };
      let buf = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        for (;;) {
          const parsed = parseReply(buf, 0);
          if (!parsed) return;
          buf = buf.subarray(parsed[1]);
          stats.commands += 1;
          if (stalled) continue;
          write(socket, run(parsed[0], state));
        }
      });
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => {});
    });
    server.listen(wantedPort, '127.0.0.1', () => { port = server.address().port; resolve(undefined); });
  });
  await listen();

  return {
    get url() { return `redis://${password ? `:${password}@` : ''}127.0.0.1:${port}`; },
    stats,
    keys: () => [...data.keys()].filter((key) => live(key)),
    /** Stop answering but keep the connection open, like a hung server. */
    stall(value = true) { stalled = value; },
    /** Drop every connection and stop listening, like a server that went down. Data is kept. */
    async down() { for (const s of sockets) s.destroy(); sockets.clear(); await new Promise((r) => server.close(r)); },
    /** Come back on the same port. */
    async up() { await listen(port); },
    flush() { data.clear(); },
    async close() { for (const s of sockets) s.destroy(); await new Promise((r) => server.close(r)); },
  };
}
