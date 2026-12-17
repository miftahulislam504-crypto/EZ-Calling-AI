import { performance } from 'node:perf_hooks';
export * from './context.mjs';
export * from './logger.mjs';
export * from './metrics.mjs';
export * from './health.mjs';

/**
 * Error reporting port. The default transport writes to the structured log and counts errors.
 * A Sentry (or equivalent) transport can be attached with `addTransport` without touching callers.
 */
export function createErrorReporter({ logger, metrics, includeStack = false }) {
  const counter = metrics?.counter('app_errors_total', 'Unexpected errors captured by the error reporter', ['source']);
  const transports = [];
  return {
    addTransport: (fn) => transports.push(fn),
    capture(error, { source = 'unknown', ...context } = {}) {
      counter?.inc({ source });
      logger.error('unexpected error', { source, error, stack: includeStack ? error?.stack?.split('\n').slice(0, 6).join(' | ') : undefined, ...context });
      for (const transport of transports) { try { transport(error, { source, ...context }); } catch { /* a failing transport must never break the request */ } }
    },
  };
}

/** Time an operation into a histogram and the debug log (lightweight tracing until OpenTelemetry is attached). */
export async function withSpan(name, histogram, fn) {
  const started = performance.now();
  try { return await fn(); } finally { histogram?.observe({ operation: name }, (performance.now() - started) / 1000); }
}
