// Phase 8 part 5: a first sizing estimate for a deployment. Pure arithmetic with every assumption named and overridable.
// The per-process throughput figures are ASSUMPTIONS until they are measured on the staging stack; replace them with measured ones.

export const DEFAULT_ASSUMPTIONS = Object.freeze({
  attemptsPerOrder: 1.4,
  peakHourShare: 0.15,          // share of a day's orders that arrive in the busiest hour
  answerRate: 0.7,
  ringSeconds: 20,
  connectedSeconds: 35,
  apiRequestsPerOrder: 4,       // order event, status reads and provider callbacks
  dashboardUsers: 10,
  requestsPerUserPerMinute: 12,
  jobsPerAttempt: 8,            // schedule, execute, callbacks, reconcile, webhook deliveries
  apiRequestsPerSecondPerInstance: 80,
  jobsPerSecondPerWorker: 20,
  dbConnectionsPerApi: 10,
  dbConnectionsPerWorker: 5,
  dbMaxConnections: 100,
  redisBytesPerQueuedJob: 2048,
  safetyFactor: 1.5,
  minInstances: 2,              // one instance is a single point of failure
});

const RANGES = {
  attemptsPerOrder: [1, 20], peakHourShare: [0.01, 1], answerRate: [0, 1], ringSeconds: [1, 180], connectedSeconds: [1, 3600], apiRequestsPerOrder: [0, 1000],
  dashboardUsers: [0, 100_000], requestsPerUserPerMinute: [0, 600], jobsPerAttempt: [1, 100], apiRequestsPerSecondPerInstance: [1, 100_000], jobsPerSecondPerWorker: [0.1, 100_000],
  dbConnectionsPerApi: [1, 200], dbConnectionsPerWorker: [1, 200], dbMaxConnections: [5, 100_000], redisBytesPerQueuedJob: [100, 1_000_000], safetyFactor: [1, 10], minInstances: [1, 64],
};

const round = (v, digits = 2) => Number(v.toFixed(digits));

/**
 * @param {{ ordersPerDay: number, providerConcurrencyLimit?: number } & Partial<Record<keyof typeof DEFAULT_ASSUMPTIONS, number>>} input
 */
export function sizeDeployment(input) {
  const ordersPerDay = Number(input?.ordersPerDay);
  if (!Number.isFinite(ordersPerDay) || ordersPerDay < 1 || ordersPerDay > 10_000_000) throw new RangeError('ordersPerDay must be between 1 and 10,000,000');
  const a = { ...DEFAULT_ASSUMPTIONS };
  for (const key of Object.keys(DEFAULT_ASSUMPTIONS)) {
    if (input[key] === undefined) continue;
    const value = Number(input[key]);
    const [min, max] = RANGES[key];
    if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`${key} must be between ${min} and ${max}`);
    a[key] = value;
  }

  const peakOrdersPerSecond = (ordersPerDay * a.peakHourShare) / 3600;
  const peakAttemptsPerSecond = peakOrdersPerSecond * a.attemptsPerOrder;
  // Little's law: calls in progress = arrival rate x time each call holds a line
  const occupancySeconds = a.answerRate * (a.ringSeconds + a.connectedSeconds) + (1 - a.answerRate) * a.ringSeconds;
  const peakConcurrentCalls = peakAttemptsPerSecond * occupancySeconds;
  const lines = Math.max(1, Math.ceil(peakConcurrentCalls * a.safetyFactor));

  const apiRequestsPerSecond = peakOrdersPerSecond * a.apiRequestsPerOrder + (a.dashboardUsers * a.requestsPerUserPerMinute) / 60;
  const jobsPerSecond = peakAttemptsPerSecond * a.jobsPerAttempt;
  const apiInstances = Math.max(a.minInstances, Math.ceil((apiRequestsPerSecond * a.safetyFactor) / a.apiRequestsPerSecondPerInstance));
  const workers = Math.max(a.minInstances, Math.ceil((jobsPerSecond * a.safetyFactor) / a.jobsPerSecondPerWorker));
  const dbConnections = apiInstances * a.dbConnectionsPerApi + workers * a.dbConnectionsPerWorker;
  const delayedJobs = Math.ceil(ordersPerDay * a.attemptsPerOrder); // worst case: a whole day of calls waiting for their time
  const redisMemoryMb = Math.max(64, Math.ceil((delayedJobs * a.redisBytesPerQueuedJob * a.safetyFactor) / (1024 * 1024)));

  const warnings = [];
  if (input.providerConcurrencyLimit !== undefined && lines > input.providerConcurrencyLimit) {
    warnings.push(`The peak needs about ${lines} lines at once and the provider allows ${input.providerConcurrencyLimit}. Calls will wait in the queue; ask the provider for more or spread the calling window.`);
  }
  if (dbConnections > a.dbMaxConnections * 0.8) warnings.push(`The processes would open ${dbConnections} database connections, above 80% of the limit of ${a.dbMaxConnections}. Add a connection pooler or raise the limit.`);
  if (a.minInstances < 2) warnings.push('With a single instance of a process, its failure or restart stops that part of the platform.');

  return {
    ordersPerDay,
    peak: { ordersPerSecond: round(peakOrdersPerSecond, 3), attemptsPerSecond: round(peakAttemptsPerSecond, 3), concurrentCalls: round(peakConcurrentCalls, 1), apiRequestsPerSecond: round(apiRequestsPerSecond, 1), jobsPerSecond: round(jobsPerSecond, 1) },
    recommended: { providerLines: lines, apiInstances, callWorkers: workers, databaseConnections: dbConnections, redisMemoryMb },
    assumptions: a,
    warnings,
    note: 'An estimate from stated assumptions, not a measurement. Measure throughput on the staging stack and replace the assumed per-process figures before buying capacity.',
  };
}
