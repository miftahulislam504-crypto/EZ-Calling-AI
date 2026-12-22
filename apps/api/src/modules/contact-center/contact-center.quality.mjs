import { AppError, QUALITY_LIMITS, newId } from '../../common/platform.mjs';
import { containsCardNumber } from './contact-center.dispositions.mjs';

/**
 * Quality review and coaching (plan 4.8). A reviewer scores a call the agent took against the workspace scorecard. A draft can be changed; a submitted review
 * is final and visible to the agent, who can acknowledge it with a short reply. Nobody reviews their own calls. Reviews hold scores and written comments only:
 * they never open a recording or a transcript, which stay behind their own permission.
 */
export function createQuality(core, { settings, dispositions }) {
  const { db, clock, services } = core;
  const reviews = db.table('quality_reviews');
  const transfers = db.table('agent_transfers');
  const now = () => clock.now().toISOString();
  const fail = (path, message) => new AppError('VALIDATION_FAILED', undefined, { details: [{ path, message }] });

  /** 0 to 100: each score from 1 to 5 counts by the weight of its criterion. */
  const totalOf = (scorecard, scores) => {
    const weights = scorecard.reduce((s, c) => s + c.weight, 0);
    const got = scorecard.reduce((s, c) => s + c.weight * (scores[c.key] ?? 0), 0);
    return weights ? Math.round((got / (weights * QUALITY_LIMITS.maxScore)) * 100) : 0;
  };

  const check = ({ scorecard, scores, comment, coachingNote, requireAll }) => {
    const keys = new Set(scorecard.map((c) => c.key));
    for (const [k, val] of Object.entries(scores)) {
      if (!keys.has(k)) throw fail(`scores.${k}`, 'is not a criterion of the scorecard');
      if (!Number.isInteger(val) || val < 1 || val > QUALITY_LIMITS.maxScore) throw fail(`scores.${k}`, `must be a whole number from 1 to ${QUALITY_LIMITS.maxScore}`);
    }
    if (requireAll) for (const c of scorecard) if (scores[c.key] === undefined) throw fail(`scores.${c.key}`, 'needs a score before the review can be submitted');
    for (const [path, text] of [['comment', comment], ['coachingNote', coachingNote]]) {
      if (text && text.length > QUALITY_LIMITS.commentLength) throw fail(path, `can be at most ${QUALITY_LIMITS.commentLength} characters`);
      if (text && containsCardNumber(text)) throw fail(path, 'must not contain a payment card number');
    }
  };

  const publicReview = (r, { forAgent = false } = {}) => {
    const agent = services.agents.getRow(r.business_id, r.agent_id);
    const call = services.calls.get(r.business_id, r.call_id);
    return {
      id: r.id, callId: r.call_id, externalOrderId: call?.snapshot?.order?.externalId ?? null, agentId: r.agent_id, agentName: agent?.name ?? 'Removed agent', status: r.status,
      scores: r.scores, totalScore: r.total_score, comment: r.comment, coachingNote: r.coaching_note, submittedAt: r.submitted_at, acknowledgedAt: r.acknowledged_at, acknowledgedNote: r.acknowledged_note,
      createdAt: r.created_at, updatedAt: r.updated_at, ...(forAgent ? {} : { reviewerUserId: r.reviewer_user_id }),
    };
  };

  const q = {
    scorecard: (businessId) => settings.get(businessId).scorecard,

    /** The agent who took the call, from the transfer log. */
    agentOfCall(businessId, callId) {
      const t = transfers.find((x) => x.business_id === businessId && x.call_id === callId && x.agent_id && ['connected', 'completed'].includes(x.status)).sort((a, b) => b.offered_at.localeCompare(a.offered_at))[0];
      return t?.agent_id ?? null;
    },

    async save({ businessId, actorUser, id, callId, scores = {}, comment, coachingNote, submit = false }) {
      return db.transaction(async () => {
        const scorecard = settings.get(businessId).scorecard;
        let row = id ? reviews.get(id) : null;
        if (id && (!row || row.business_id !== businessId)) throw new AppError('NOT_FOUND', 'Review not found');
        if (row && row.status !== 'draft') throw new AppError('CONFLICT', 'A submitted review cannot be changed');
        if (row && row.reviewer_user_id !== actorUser.id) throw new AppError('FORBIDDEN', 'Only the reviewer can change a draft');
        const targetCall = row?.call_id ?? callId;
        const call = services.calls.get(businessId, targetCall);
        if (!call) throw new AppError('NOT_FOUND', 'Call not found');
        const agentId = row?.agent_id ?? q.agentOfCall(businessId, targetCall);
        if (!agentId) throw fail('callId', 'was not taken by an agent, so there is nobody to review');
        const agent = services.agents.getRow(businessId, agentId);
        if (agent?.user_id && agent.user_id === actorUser.id) throw new AppError('FORBIDDEN', 'You cannot review your own calls');
        const merged = { ...(row?.scores ?? {}), ...scores };
        const nextComment = comment !== undefined ? (comment || null) : row?.comment ?? null;
        const nextCoaching = coachingNote !== undefined ? (coachingNote || null) : row?.coaching_note ?? null;
        check({ scorecard, scores: merged, comment: nextComment, coachingNote: nextCoaching, requireAll: submit });
        const stamp = now();
        const cols = { scores: merged, total_score: Object.keys(merged).length ? totalOf(scorecard, merged) : null, comment: nextComment, coaching_note: nextCoaching, updated_at: stamp, ...(submit ? { status: 'submitted', submitted_at: stamp, total_score: totalOf(scorecard, merged) } : {}) };
        if (row) row = reviews.update(row.id, cols);
        else {
          if (reviews.findOne((r) => r.call_id === targetCall && r.reviewer_user_id === actorUser.id)) throw new AppError('CONFLICT', 'You already have a review for this call');
          row = reviews.insert({ id: newId(), business_id: businessId, call_id: targetCall, agent_id: agentId, reviewer_user_id: actorUser.id, status: 'draft', submitted_at: null, acknowledged_at: null, acknowledged_note: null, created_at: stamp, ...cols });
        }
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: submit ? 'quality_review.submitted' : 'quality_review.saved', targetType: 'quality_review', targetId: row.id, metadata: { agentId, totalScore: row.total_score } });
        return publicReview(row);
      });
    },

    get(businessId, id) { const r = reviews.get(id); return r && r.business_id === businessId ? publicReview(r) : null; },

    /** @param {any} businessId @param {any} [options] */
    list(businessId, { agentId, status, limit = 50 } = {}) {
      const rows = reviews.find((r) => r.business_id === businessId && (!agentId || r.agent_id === agentId) && (!status || r.status === status)).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, limit);
      return { items: rows.map((r) => publicReview(r)) };
    },

    /** Per agent: reviews, average score and what is waiting; plus calls taken in the window that nobody has reviewed yet. */
    summary(businessId, sinceMs) {
      const since = new Date(sinceMs).toISOString();
      const rows = reviews.find((r) => r.business_id === businessId && r.status !== 'draft' && r.submitted_at >= since);
      const byAgent = new Map();
      for (const r of rows) { const e = byAgent.get(r.agent_id) ?? { agentId: r.agent_id, reviews: 0, total: 0, acknowledged: 0 }; e.reviews += 1; e.total += r.total_score ?? 0; if (r.acknowledged_at) e.acknowledged += 1; byAgent.set(r.agent_id, e); }
      const unreviewed = transfers.find((t) => t.business_id === businessId && t.agent_id && ['connected', 'completed'].includes(t.status) && t.offered_at >= since && !reviews.findOne((r) => r.call_id === t.call_id)).sort((a, b) => b.offered_at.localeCompare(a.offered_at)).slice(0, 20);
      return {
        agents: [...byAgent.values()].map((e) => ({ agentId: e.agentId, name: services.agents.getRow(businessId, e.agentId)?.name ?? 'Removed agent', reviews: e.reviews, averageScore: Math.round(e.total / e.reviews), acknowledged: e.acknowledged })).sort((a, b) => b.averageScore - a.averageScore),
        totals: { reviews: rows.length, averageScore: rows.length ? Math.round(rows.reduce((s, r) => s + (r.total_score ?? 0), 0) / rows.length) : null, awaitingAcknowledgement: rows.filter((r) => !r.acknowledged_at).length },
        unreviewed: unreviewed.map((t) => ({ callId: t.call_id, agentId: t.agent_id, agentName: services.agents.getRow(businessId, t.agent_id)?.name ?? 'Removed agent', takenAt: t.answered_at ?? t.offered_at, durationSeconds: t.duration_seconds })),
      };
    },

    // ---- the agent's own view

    forAgent(businessId, agentId) { return { items: reviews.find((r) => r.business_id === businessId && r.agent_id === agentId && r.status !== 'draft').sort((a, b) => b.submitted_at.localeCompare(a.submitted_at)).map((r) => publicReview(r, { forAgent: true })), scorecard: q.scorecard(businessId) }; },

    async acknowledge({ businessId, actorUser, id, agentId, note }) {
      if (note && containsCardNumber(note)) throw fail('note', 'must not contain a payment card number');
      if (note && note.length > QUALITY_LIMITS.commentLength) throw fail('note', `can be at most ${QUALITY_LIMITS.commentLength} characters`);
      return db.transaction(async () => {
        const row = reviews.get(id);
        if (!row || row.business_id !== businessId || row.agent_id !== agentId || row.status === 'draft') throw new AppError('NOT_FOUND', 'Review not found');
        if (row.acknowledged_at) throw new AppError('CONFLICT', 'You already acknowledged this review');
        const updated = reviews.update(id, { status: 'acknowledged', acknowledged_at: now(), acknowledged_note: note || null, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'quality_review.acknowledged', targetType: 'quality_review', targetId: id, metadata: {} });
        return publicReview(updated, { forAgent: true });
      });
    },
  };
  return q;
}
