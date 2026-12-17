// Provider selection gate (plan section 6.1).
// A provider is never accepted on marketing claims alone: criteria that depend on the real
// Bangladesh mobile network must carry real-network evidence before a hard gate can pass.

export const CRITERION_STATUSES = Object.freeze(['pass', 'partial', 'fail', 'unknown']);
export const EVIDENCE_TYPES = Object.freeze(['real_network', 'sandbox', 'documentation', 'none']);

/** Weights sum to 100. hard = must pass for the provider to be eligible. */
export const GATE_CRITERIA = Object.freeze([
  { id: 'outbound_coverage', label: 'Bangladesh mobile network outbound coverage', weight: 12, hard: true, requiresRealNetwork: true },
  { id: 'caller_id', label: 'Approved caller ID / number provisioning', weight: 10, hard: true, requiresRealNetwork: true },
  { id: 'bangla_audio', label: 'Bengali TTS or audio playback', weight: 10, hard: true, requiresRealNetwork: true },
  { id: 'dtmf_reliability', label: 'DTMF capture reliability', weight: 12, hard: true, requiresRealNetwork: true },
  { id: 'status_webhooks', label: 'Call status webhooks', weight: 8, hard: true, requiresRealNetwork: true },
  { id: 'transfer_bridge', label: 'Call transfer / bridge', weight: 8, hard: true, requiresRealNetwork: true },
  { id: 'concurrency', label: 'Concurrent call capacity', weight: 6, hard: false, requiresRealNetwork: true },
  { id: 'rate_limits_billing', label: 'Rate limits and per-minute billing', weight: 4, hard: false, requiresRealNetwork: false },
  { id: 'billing_increment', label: 'Billing increment and failed-call charges', weight: 5, hard: false, requiresRealNetwork: false },
  { id: 'uptime_sla', label: 'API uptime and support SLA', weight: 4, hard: false, requiresRealNetwork: false },
  { id: 'webhook_security', label: 'Webhook signature / security', weight: 6, hard: true, requiresRealNetwork: false },
  { id: 'data_location', label: 'Data location and retention', weight: 3, hard: false, requiresRealNetwork: false },
  { id: 'regulatory', label: 'Regulatory requirements and business verification', weight: 6, hard: true, requiresRealNetwork: false },
  { id: 'media_streaming', label: 'Media streaming support for future AI agent', weight: 3, hard: false, requiresRealNetwork: false },
  { id: 'portability', label: 'Portability and exit process', weight: 3, hard: false, requiresRealNetwork: false },
]);

export const DEFAULT_EXIT_THRESHOLDS = Object.freeze({ minCalls: 50, minSuccessRate: 0.95 });

const UNKNOWN_RESULT = Object.freeze({ status: 'unknown', evidenceType: 'none', evidence: '' });

function readResult(providerId, criterionId, raw) {
  const result = raw ?? UNKNOWN_RESULT;
  if (!CRITERION_STATUSES.includes(result.status)) {
    throw new Error(`Provider "${providerId}" criterion "${criterionId}": invalid status "${result.status}".`);
  }
  const evidenceType = result.evidenceType ?? 'none';
  if (!EVIDENCE_TYPES.includes(evidenceType)) {
    throw new Error(`Provider "${providerId}" criterion "${criterionId}": invalid evidenceType "${evidenceType}".`);
  }
  return { status: result.status, evidenceType };
}

function creditFor(criterion, { status, evidenceType }) {
  let credit = status === 'pass' ? 1 : status === 'partial' ? 0.5 : 0;
  // Claims that were not observed on the real network never earn full credit.
  if (criterion.requiresRealNetwork && status !== 'unknown' && evidenceType !== 'real_network') {
    credit = Math.min(credit, 0.5);
  }
  return credit;
}

function gateFor(criterion, { status, evidenceType }) {
  if (status === 'fail') return 'failed';
  if (status === 'pass' && (!criterion.requiresRealNetwork || evidenceType === 'real_network')) return 'passed';
  return 'unverified';
}

/**
 * @param {{providerId: string, name?: string, criteria?: Record<string, any>,
 *          reliability?: {totalCalls: number, successfulCalls: number}}} entry
 */
export function evaluateProvider(entry) {
  if (!entry || typeof entry.providerId !== 'string' || entry.providerId.length === 0) {
    throw new Error('Provider entry requires a providerId.');
  }
  const given = entry.criteria ?? {};
  const knownIds = new Set(GATE_CRITERIA.map((c) => c.id));
  for (const key of Object.keys(given)) {
    if (!knownIds.has(key)) {
      throw new Error(`Provider "${entry.providerId}": unknown criterion "${key}".`);
    }
  }

  let score = 0;
  const hardGates = [];
  const unverifiedCriteria = [];

  for (const criterion of GATE_CRITERIA) {
    const result = readResult(entry.providerId, criterion.id, given[criterion.id]);
    score += criterion.weight * creditFor(criterion, result);
    const gate = gateFor(criterion, result);
    if (criterion.hard) hardGates.push({ id: criterion.id, label: criterion.label, gate });
    if (gate === 'unverified' || (!criterion.hard && result.status === 'unknown')) {
      unverifiedCriteria.push(criterion.id);
    }
  }

  let verdict = 'eligible';
  if (hardGates.some((g) => g.gate === 'failed')) verdict = 'rejected';
  else if (hardGates.some((g) => g.gate === 'unverified')) verdict = 'incomplete';

  let reliability = null;
  if (entry.reliability) {
    const { totalCalls, successfulCalls } = entry.reliability;
    if (!Number.isInteger(totalCalls) || !Number.isInteger(successfulCalls) || totalCalls < 0 || successfulCalls < 0 || successfulCalls > totalCalls) {
      throw new Error(`Provider "${entry.providerId}": invalid reliability counts.`);
    }
    reliability = { totalCalls, successfulCalls, successRate: totalCalls === 0 ? 0 : successfulCalls / totalCalls };
  }

  return {
    providerId: entry.providerId,
    name: entry.name ?? entry.providerId,
    score: Number(score.toFixed(2)),
    verdict,
    hardGates,
    unverifiedCriteria,
    reliability,
  };
}

const VERDICT_ORDER = { eligible: 0, incomplete: 1, rejected: 2 };

export function rankProviders(evaluations) {
  return [...evaluations].sort((a, b) => VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] || b.score - a.score);
}

/** Phase 0 exit criterion: one provider is eligible AND completed a sufficient real-network run. */
export function meetsPhase0Exit(evaluations, thresholds = DEFAULT_EXIT_THRESHOLDS) {
  return evaluations.some(
    (e) =>
      e.verdict === 'eligible' &&
      e.reliability !== null &&
      e.reliability.totalCalls >= thresholds.minCalls &&
      e.reliability.successRate >= thresholds.minSuccessRate,
  );
}

/** Template with every criterion set to unknown, used for docs/phase-0/data. */
export function blankProviderEntry(providerId, name) {
  const criteria = {};
  for (const c of GATE_CRITERIA) criteria[c.id] = { status: 'unknown', evidenceType: 'none', evidence: '' };
  return { providerId, name, criteria, reliability: { totalCalls: 0, successfulCalls: 0 } };
}
