import { randomBytes } from 'node:crypto';

/** Environments from plan section 18. Staging and production are "strict": unsafe settings are refused. */
export const APP_ENVS = Object.freeze(['local', 'test', 'staging', 'production']);

export class ConfigError extends Error {
  constructor(problems) {
    super(`Invalid configuration:\n - ${problems.join('\n - ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

const bool = (value, fallback) => (value === undefined || value === '' ? fallback : ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase()));
const int = (value, fallback) => (value === undefined || value === '' ? fallback : Number.parseInt(value, 10));
const list = (value) => (value ? value.split(',').map((s) => s.trim()).filter(Boolean) : []);

/**
 * Parse and validate configuration. Every problem is reported at once so a deployment fails fast and clearly.
 * @param {Record<string, string | undefined>} [env]
 */
export function loadConfig(env = process.env) {
  const problems = [];
  const appEnv = env.APP_ENV ?? 'local';
  if (!APP_ENVS.includes(appEnv)) problems.push(`APP_ENV must be one of ${APP_ENVS.join(', ')}`);
  const strict = appEnv === 'staging' || appEnv === 'production';

  const oneOf = (name, allowed, fallback) => {
    const value = env[name] ?? fallback;
    if (!allowed.includes(value)) problems.push(`${name} must be one of ${allowed.join(', ')}`);
    return value;
  };
  /** @param {string} name @param {number} fallback @param {{ min?: number, max?: number }} [range] */
  const numeric = (name, fallback, { min, max } = {}) => {
    const value = int(env[name], fallback);
    if (!Number.isInteger(value) || (min !== undefined && value < min) || (max !== undefined && value > max)) {
      problems.push(`${name} must be an integer${min !== undefined ? ` >= ${min}` : ''}${max !== undefined ? ` and <= ${max}` : ''}`);
      return fallback;
    }
    return value;
  };

  const publicUrl = env.PUBLIC_URL ?? 'http://localhost:3000';
  try {
    const url = new URL(publicUrl);
    if (strict && url.protocol !== 'https:') problems.push('PUBLIC_URL must use https in staging and production');
  } catch { problems.push('PUBLIC_URL must be a valid URL'); }

  const storeDriver = oneOf('STORE_DRIVER', ['memory', 'file', 'postgres'], 'memory');
  const queueDriver = oneOf('QUEUE_DRIVER', ['memory', 'bullmq'], 'memory');
  const allowNonDurable = bool(env.ALLOW_NON_DURABLE_STORE, false);
  if (strict && storeDriver !== 'postgres' && !allowNonDurable) problems.push('STORE_DRIVER must be postgres in staging and production (set ALLOW_NON_DURABLE_STORE=true only for a throwaway dry run)');
  if (strict && queueDriver !== 'bullmq' && !allowNonDurable) problems.push('QUEUE_DRIVER must be bullmq in staging and production');
  if (storeDriver === 'postgres' && !env.DATABASE_URL) problems.push('DATABASE_URL is required when STORE_DRIVER=postgres');
  if (queueDriver === 'bullmq' && !env.REDIS_URL) problems.push('REDIS_URL is required when QUEUE_DRIVER=bullmq');

  // Application secret: 32 random bytes, base64. Generated only for local and test runs.
  let secretKey;
  let secretKeyEphemeral = false;
  if (env.APP_SECRET_KEY) {
    secretKey = Buffer.from(env.APP_SECRET_KEY, 'base64');
    if (secretKey.length !== 32) problems.push('APP_SECRET_KEY must be 32 bytes encoded as base64');
  } else if (strict) {
    problems.push('APP_SECRET_KEY is required in staging and production');
  } else { secretKey = randomBytes(32); secretKeyEphemeral = true; }
  const previousKey = env.APP_SECRET_KEY_PREVIOUS ? Buffer.from(env.APP_SECRET_KEY_PREVIOUS, 'base64') : undefined;
  if (previousKey && previousKey.length !== 32) problems.push('APP_SECRET_KEY_PREVIOUS must be 32 bytes encoded as base64');

  const requireMfa = bool(env.REQUIRE_MFA_FOR_PRIVILEGED, true);
  if (strict && !requireMfa) problems.push('REQUIRE_MFA_FOR_PRIVILEGED cannot be false in staging and production');

  const scryptN = numeric('PASSWORD_SCRYPT_N', 2 ** 15, { min: 1024 });
  if (strict && scryptN < 2 ** 15) problems.push('PASSWORD_SCRYPT_N must be at least 32768 in staging and production');
  if (scryptN & (scryptN - 1)) problems.push('PASSWORD_SCRYPT_N must be a power of two');

  const cookieSecure = bool(env.COOKIE_SECURE, strict);
  if (strict && !cookieSecure) problems.push('COOKIE_SECURE cannot be false in staging and production');

  // Integration layer (Phase 2). Insecure and private webhook targets are convenient locally and refused in staging and production.
  const allowInsecureWebhooks = bool(env.ALLOW_INSECURE_WEBHOOK_URLS, !strict);
  const allowPrivateWebhooks = bool(env.ALLOW_PRIVATE_WEBHOOK_TARGETS, !strict);
  if (strict && allowInsecureWebhooks) problems.push('ALLOW_INSECURE_WEBHOOK_URLS cannot be true in staging and production');
  if (strict && allowPrivateWebhooks) problems.push('ALLOW_PRIVATE_WEBHOOK_TARGETS cannot be true in staging and production');

  // Voice layer (Phase 3). Audio files live in an object store; local disk suits one host, S3 is needed when API and workers run apart.
  const storageDriver = oneOf('STORAGE_DRIVER', ['memory', 'local', 's3'], appEnv === 'test' ? 'memory' : 'local');
  if (strict && storageDriver !== 's3' && !allowNonDurable) problems.push('STORAGE_DRIVER must be s3 in staging and production (set ALLOW_NON_DURABLE_STORE=true only for a throwaway dry run)');

  const dashboardPort = numeric('DASHBOARD_PORT', 3000, { min: 0, max: 65535 });
  const saasMode = oneOf('SAAS_MODE', ['private', 'saas'], 'private');
  const allowSandboxMail = bool(env.ALLOW_SANDBOX_MAIL, false);
  if (strict && saasMode === 'saas' && (env.MAIL_ADAPTER ?? 'sandbox') === 'sandbox' && !allowSandboxMail) problems.push('SAAS_MODE=saas needs a real mail adapter in staging and production: invitations, email verification and password reset cannot work with the sandbox mail adapter (ALLOW_SANDBOX_MAIL=true is a dry-run override)');

  const config = {
    appEnv, strict,
    isProduction: appEnv === 'production',
    http: {
      host: env.API_HOST ?? '127.0.0.1',
      port: numeric('API_PORT', 4000, { min: 0, max: 65535 }),
      trustProxy: bool(env.TRUST_PROXY, false),
      maxBodyBytes: numeric('MAX_BODY_BYTES', 1_048_576, { min: 1024 }),
      requestTimeoutMs: numeric('REQUEST_TIMEOUT_MS', 15_000, { min: 1000 }),
      shutdownGraceMs: numeric('SHUTDOWN_GRACE_MS', 10_000, { min: 0 }),
    },
    dashboard: {
      port: dashboardPort,
      apiBaseUrl: env.API_BASE_URL ?? 'http://127.0.0.1:4000',
    },
    publicUrl,
    // Loopback origins are accepted only outside staging and production, so opening the dashboard by IP address works locally.
    allowedOrigins: [...new Set([new URL(publicUrl.startsWith('http') ? publicUrl : 'http://localhost:3000').origin, ...list(env.ALLOWED_ORIGINS), ...(strict ? [] : [`http://localhost:${dashboardPort}`, `http://127.0.0.1:${dashboardPort}`])])],
    store: { driver: storeDriver, dataDir: env.DATA_DIR ?? './data', databaseUrl: env.DATABASE_URL, allowNonDurable },
    queue: { driver: queueDriver, redisUrl: env.REDIS_URL },
    secrets: { key: secretKey, previousKey, ephemeral: secretKeyEphemeral },
    auth: {
      registrationMode: oneOf('REGISTRATION_MODE', ['bootstrap', 'open', 'closed'], 'bootstrap'),
      requireMfaForPrivileged: requireMfa,
      sessionIdleMinutes: numeric('SESSION_IDLE_MINUTES', 30, { min: 1 }),
      sessionAbsoluteHours: numeric('SESSION_ABSOLUTE_HOURS', 168, { min: 1 }),
      cookieSecure,
      scryptN,
      loginMaxFailures: numeric('LOGIN_MAX_FAILURES', 5, { min: 1 }),
      loginLockoutMinutes: numeric('LOGIN_LOCKOUT_MINUTES', 15, { min: 1 }),
      mfaIssuer: env.MFA_ISSUER ?? 'EZ Calling AI', // the product name (packages/contracts/src/brand.mjs); packages do not import each other
    },
    rateLimit: {
      perMinute: numeric('RATE_LIMIT_PER_MINUTE', 300, { min: 1 }),
      authPerMinute: numeric('RATE_LIMIT_AUTH_PER_MINUTE', 20, { min: 1 }),
    },
    integrations: {
      keyRateLimitPerMinute: numeric('API_KEY_RATE_LIMIT_PER_MINUTE', 600, { min: 1 }),
      keyIpRateLimitPerMinute: numeric('API_KEY_IP_RATE_LIMIT_PER_MINUTE', 3000, { min: 1 }),
      webhookTimeoutMs: numeric('WEBHOOK_TIMEOUT_MS', 10_000, { min: 100, max: 60_000 }),
      webhookMaxAttempts: numeric('WEBHOOK_MAX_ATTEMPTS', 8, { min: 1, max: 20 }),
      webhookBackoffBaseMs: numeric('WEBHOOK_BACKOFF_BASE_MS', 30_000, { min: 1 }),
      webhookCircuitThreshold: numeric('WEBHOOK_CIRCUIT_THRESHOLD', 10, { min: 1 }),
      webhookCircuitOpenMs: numeric('WEBHOOK_CIRCUIT_OPEN_MS', 300_000, { min: 1 }),
      allowInsecureWebhookUrls: allowInsecureWebhooks,
      allowPrivateWebhookTargets: allowPrivateWebhooks,
    },
    storage: { driver: storageDriver, dir: env.STORAGE_DIR ?? `${env.DATA_DIR ?? './data'}/objects` },
    calls: {
      schedulerIntervalMs: numeric('CALL_SCHEDULER_INTERVAL_MS', 15_000, { min: 100 }),
      claimLeaseSeconds: numeric('CALL_CLAIM_LEASE_SECONDS', 120, { min: 5 }),
      providerTimeoutMs: numeric('PROVIDER_TIMEOUT_MS', 15_000, { min: 100, max: 120_000 }),
      reconcileAfterSeconds: numeric('CALL_RECONCILE_AFTER_SECONDS', 45, { min: 0 }),
      reconcileMaxChecks: numeric('CALL_RECONCILE_MAX_CHECKS', 6, { min: 1, max: 50 }),
      stuckAfterMinutes: numeric('CALL_STUCK_AFTER_MINUTES', 45, { min: 1 }),
      signedUrlTtlSeconds: numeric('AUDIO_URL_TTL_SECONDS', 600, { min: 30, max: 86_400 }),
      providerCircuitThreshold: numeric('PROVIDER_CIRCUIT_THRESHOLD', 5, { min: 1 }),
      providerCircuitOpenMs: numeric('PROVIDER_CIRCUIT_OPEN_MS', 120_000, { min: 1 }),
      providerOutageRetrySeconds: numeric('PROVIDER_OUTAGE_RETRY_SECONDS', 120, { min: 1 }),
    },
    // Operations layer (Phase 4): agents, live monitor, alerts, retention.
    ops: {
      agentsTickMs: numeric('AGENTS_TICK_MS', 15_000, { min: 100 }),
      agentBusyMaxMinutes: numeric('AGENT_BUSY_MAX_MINUTES', 180, { min: 1 }),
      alertsIntervalMs: numeric('OPS_ALERTS_INTERVAL_MS', 60_000, { min: 100 }),
      streamIntervalMs: numeric('MONITOR_STREAM_INTERVAL_MS', 5000, { min: 100 }),
      retentionIntervalMs: numeric('RETENTION_INTERVAL_MS', 3_600_000, { min: 1000 }),
    },
    // Phase 7: the multi-business SaaS release. In `private` mode there are no plans, quotas or verification gates (one business, its own deployment).
    saas: {
      mode: saasMode,
      billingIntervalMs: numeric('BILLING_INTERVAL_MS', 300_000, { min: 100 }),
      mailAdapter: oneOf('MAIL_ADAPTER', ['sandbox'], 'sandbox'),
      paymentGateway: oneOf('PAYMENT_GATEWAY', ['sandbox'], 'sandbox'),
      allowSandboxMail,
      supportEmail: env.SUPPORT_EMAIL ?? 'support@example.com',
      statusRetentionDays: numeric('STATUS_RETENTION_DAYS', 90, { min: 1 }),
    },
    // false: this process serves HTTP only and a separate worker process (apps/webhook-worker) runs the queue consumers.
    workers: { inApi: bool(env.RUN_WORKERS_IN_API, true) },
    metricsToken: env.METRICS_TOKEN || undefined,
    logLevel: oneOf('LOG_LEVEL', ['debug', 'info', 'warn', 'error', 'silent'], appEnv === 'test' ? 'silent' : 'info'),
  };

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze(config);
}
