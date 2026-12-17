// Call worker process (plan sections 7.1 and 18): the call scheduler, call execution, provider reconciliation and call hang-up jobs. Scheduler and execution run in this one process in Phase 3; the plan lists a separate scheduler worker, which can be split out by starting the same code with a role filter.
// It runs the same modules as the API from the same codebase, without serving the public API. Set RUN_WORKERS_IN_API=false on the API
// processes when this worker runs, so each job type has one home.
//
// Requires a shared queue and database. Until the PostgreSQL and BullMQ drivers exist (they need network access to build and test),
// the in-process drivers are refused; see guard.mjs and docs/phase-3/README.md.
import http from 'node:http';
import { ConfigError, loadConfig } from '../../api/src/common/platform.mjs';
import { createApp } from '../../api/src/app.mjs';
import { sharedBackendProblems } from './guard.mjs';

let config;
try { config = loadConfig(); } catch (error) {
  if (error instanceof ConfigError) { process.stderr.write(`${error.message}\n`); process.exit(1); }
  throw error;
}
const problems = sharedBackendProblems(config);
if (problems.length > 0) {
  process.stderr.write(`The call worker cannot start:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
  process.exit(1);
}

const app = await createApp(config).catch((error) => { process.stderr.write(`Startup failed: ${error.message}\n`); process.exit(1); });
await app.startWorkers({ only: ['calls', 'ops'] }); // ops: alert evaluation and the retention job

const { health, logger } = app.core;
const healthServer = http.createServer(async (req, res) => {
  const ready = req.url === '/health/ready';
  const body = ready ? await health.ready() : health.live();
  res.writeHead(body.status === 'down' ? 503 : 200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
});
const healthPort = Number(process.env.WORKER_HEALTH_PORT ?? 4100);
healthServer.listen(healthPort, process.env.WORKER_HEALTH_HOST ?? '127.0.0.1', () => logger.info('call worker running', { healthPort }));

let stopping = false;
const stop = async (signal) => {
  if (stopping) return;
  stopping = true;
  logger.info('signal received', { signal });
  healthServer.close();
  await app.close();
  process.exit(0);
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
process.on('unhandledRejection', (reason) => app.core.errors.capture(reason instanceof Error ? reason : new Error(String(reason)), { source: 'unhandledRejection' }));
