import { ConfigError, loadConfig } from './common/platform.mjs';
import { createApp } from './app.mjs';

let config;
try { config = loadConfig(); } catch (error) {
  if (error instanceof ConfigError) { process.stderr.write(`${error.message}\n`); process.exit(1); }
  throw error;
}

const app = await createApp(config).catch((error) => { process.stderr.write(`Startup failed: ${error.message}\n`); process.exit(1); });
await app.listen();

let stopping = false;
const stop = async (signal) => {
  if (stopping) return;
  stopping = true;
  app.core.logger.info('signal received', { signal });
  await app.close();
  process.exit(0);
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
process.on('unhandledRejection', (reason) => app.core.errors.capture(reason instanceof Error ? reason : new Error(String(reason)), { source: 'unhandledRejection' }));
