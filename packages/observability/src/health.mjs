/**
 * Liveness and readiness registry (plan section 18: health and readiness endpoints).
 * Liveness only says the process can answer. Readiness runs the dependency checks.
 */
export function createHealth({ timeoutMs = 2000 } = {}) {
  const checks = new Map();
  return {
    register(name, check, { critical = true } = {}) { checks.set(name, { check, critical }); },
    live: () => ({ status: 'ok' }),
    async ready() {
      const results = {};
      await Promise.all([...checks].map(async ([name, { check, critical }]) => {
        const started = performance.now();
        let timer;
        try {
          await Promise.race([
            Promise.resolve().then(check),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs); }),
          ]);
          results[name] = { status: 'ok', critical, latencyMs: Math.round(performance.now() - started) };
        } catch (error) {
          results[name] = { status: 'down', critical, latencyMs: Math.round(performance.now() - started), error: error instanceof Error ? error.message : 'failed' };
        } finally { clearTimeout(timer); }
      }));
      const down = Object.values(results).filter((r) => r.status === 'down');
      const status = down.some((r) => r.critical) ? 'down' : down.length ? 'degraded' : 'ok';
      return { status, checks: results };
    },
  };
}
