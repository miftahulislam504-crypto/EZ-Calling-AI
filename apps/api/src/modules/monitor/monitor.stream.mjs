import { AppError, MONITOR, roleHasPermission } from '../../common/platform.mjs';

/**
 * Server-sent events for the live monitor (plan 7.2, "Realtime: WebSocket/SSE"). One snapshot is pushed right away and then every few seconds.
 * The stream closes by itself when the session ends or expires, when the person loses access, and when the server shuts down; the browser reconnects.
 */
export function createMonitorStream(core, monitor) {
  const { clock, config, services, logger } = core;
  const perUser = new Map();

  /** Refuse before any header is written, so the client gets a normal JSON error. */
  const admit = (userId) => { if ((perUser.get(userId) ?? 0) >= MONITOR.maxStreamsPerUser) throw new AppError('RATE_LIMITED', 'Too many live views are open for this account. Close one and try again'); };

  const open = ({ res, auth, tenant, environment }) => {
    const key = auth.user.id;
    perUser.set(key, (perUser.get(key) ?? 0) + 1);
    const handle = { close: () => finish() };
    core.streams.add(handle);
    let closed = false; let busy = false;
    const timers = [];
    function finish() {
      if (closed) return;
      closed = true;
      for (const t of timers) clearInterval(t);
      core.streams.delete(handle);
      perUser.set(key, Math.max((perUser.get(key) ?? 1) - 1, 0));
      try { res.end(); } catch { /* the client is already gone */ }
    }
    const stillAllowed = () => {
      const s = services.auth.sessions.get(auth.session.id);
      const now = clock.nowMs();
      if (!s || s.revoked_at || Date.parse(s.expires_at) <= now || Date.parse(s.idle_expires_at) <= now) return false;
      const member = services.members.getActive(auth.user.id, tenant.businessId);
      return Boolean(member) && roleHasPermission(member.role, 'monitor.read');
    };
    const push = async () => {
      if (closed || busy) return;
      busy = true;
      try {
        if (!stillAllowed()) { res.write('event: closed\ndata: {"reason":"session_or_access_ended"}\n\n'); finish(); return; }
        const snapshot = await monitor.snapshot(tenant.businessId, environment);
        if (!closed) res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
      } catch (error) { logger.warn({ err: error.message }, 'monitor stream snapshot failed'); } finally { busy = false; }
    };
    res.on('close', finish);
    res.write(`retry: ${config.ops.streamIntervalMs * 2}\n\n`);
    void push();
    timers.push(setInterval(push, config.ops.streamIntervalMs));
    timers.push(setInterval(() => { if (!closed) res.write(': keep-alive\n\n'); }, MONITOR.heartbeatSeconds * 1000));
    for (const t of timers) t.unref?.();
  };
  return { admit, open };
}
