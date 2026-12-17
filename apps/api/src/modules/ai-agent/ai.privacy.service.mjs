const DAY_MS = 86_400_000;

/**
 * What an AI conversation records, and for how long (plan 15.2). Transcript text, summaries and metadata have separate periods set in the agent
 * configuration. When the transcript period ends the text of each turn is cleared but the row stays, so counts and cost still add up. A summary is
 * cleared when its own, longer, period ends. A customer's erasure request clears both at once. Tool calls and usage rows hold no transcript text.
 */
export function createAiPrivacyService(core, { agentSvc }) {
  const { db, clock, services, metrics } = core;
  const convs = db.table('ai_conversations'); const turns = db.table('ai_turns');
  const now = () => clock.now().toISOString();
  const purged = metrics.counter('ai_purged_total', 'AI transcript rows and summaries cleared', ['kind']);

  function clearTranscript(conv) {
    let n = 0;
    for (const t of turns.find((x) => x.conversation_id === conv.id && !x.purged_at)) { turns.update(t.id, { text: null, purged_at: now() }); n += 1; }
    return n;
  }

  return {
    /** Clear transcripts and summaries whose period ended. Runs on a schedule for every workspace. */
    async purgeExpired() {
      return db.transaction(async () => {
      const nowMs = clock.nowMs(); let transcripts = 0; let summaries = 0;
      for (const c of convs.find((x) => x.status !== 'active')) {
        const agent = agentSvc.get(c.agent_id); const cfg = agentSvc.version(c.agent_id, c.agent_version)?.config ?? agent?.config; if (!cfg) continue;
        const endedMs = Date.parse(c.ended_at ?? c.started_at);
        if (!c.transcript_purged_at && nowMs - endedMs > cfg.retention.transcriptDays * DAY_MS) { const n = clearTranscript(c); transcripts += n; convs.update(c.id, { transcript_purged_at: now(), updated_at: now() }); purged.inc({ kind: 'transcript' }); }
        if (c.summary && nowMs - endedMs > cfg.retention.summaryDays * DAY_MS) { convs.update(c.id, { summary: null, updated_at: now() }); summaries += 1; purged.inc({ kind: 'summary' }); }
      }
      return { transcripts, summaries };
      });
    },

    /** Part of erasing a customer: their conversations lose text and summary at once. */
    redactCustomer(businessId, customer) {
      let count = 0;
      const calls = new Set(db.table('calls').find((c) => c.business_id === businessId && (c.customer_id === customer.id || c.phone === customer.phone)).map((c) => c.id));
      for (const c of convs.find((x) => x.business_id === businessId && (x.customer_id === customer.id || calls.has(x.call_id)))) {
        clearTranscript(c); convs.update(c.id, { summary: null, customer_id: null, transcript_purged_at: c.transcript_purged_at ?? now(), updated_at: now() }); count += 1;
      }
      return count;
    },

    /** Part of a customer data export: what the assistant and the customer said, with outcome and date. */
    exportForCustomer(businessId, customer) {
      const calls = new Set(db.table('calls').find((c) => c.business_id === businessId && (c.customer_id === customer.id || c.phone === customer.phone)).map((c) => c.id));
      return convs.find((x) => x.business_id === businessId && (x.customer_id === customer.id || calls.has(x.call_id))).map((c) => ({
        startedAt: c.started_at, result: c.result, summary: c.summary,
        turns: turns.find((t) => t.conversation_id === c.id).sort((a, b) => a.seq - b.seq).map((t) => ({ speaker: t.speaker, text: t.text })),
      }));
    },
  };
}
