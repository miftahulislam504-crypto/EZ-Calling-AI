import { createSettings } from './contact-center.settings.mjs';
import { createSkills } from './contact-center.skills.mjs';
import { createDispositions } from './contact-center.dispositions.mjs';
import { createQueue } from './contact-center.queue.mjs';
import { createQuality } from './contact-center.quality.mjs';
import { createConsole } from './contact-center.console.mjs';

/**
 * The advanced contact center (plan 4.8, Phase 8). It adds to the agents module of Phase 4 without changing it: skills and skill routing, a wait queue with
 * announcements, warm transfer, dispositions and notes, a screen-pop, a supervisor wall, a callback queue, quality review and coaching, and a softphone
 * session. The agents module and the call flows call the hooks at the bottom through `core.services`.
 */
export function createContactCenterService(core) {
  const settings = createSettings(core);
  const skills = createSkills(core, { settings });
  const dispositions = createDispositions(core, { settings });
  const queue = createQueue(core, { settings, skills });
  const quality = createQuality(core, { settings, dispositions });
  const console = createConsole(core, { settings, skills, dispositions, queue });
  const { db } = core;
  const callIdsOf = (businessId, customer) => new Set(db.table('calls').find((c) => c.business_id === businessId && (c.customer_id === customer.id || c.phone === customer.phone)).map((c) => c.id));
  return {
    settings, skills, dispositions, queue, quality, console,

    /** Erasure of one customer (plan 15.2): the notes agents wrote about them and the free text of their dispositions go. The codes and the counts stay. */
    redactCustomer(businessId, customer) {
      const calls = callIdsOf(businessId, customer);
      let removed = 0;
      for (const n of db.table('agent_notes').find((x) => x.business_id === businessId && (x.customer_id === customer.id || calls.has(x.call_id)))) { db.table('agent_notes').delete(n.id); removed += 1; }
      for (const r of db.table('call_dispositions').find((x) => x.business_id === businessId && calls.has(x.call_id) && x.note)) { db.table('call_dispositions').update(r.id, { note: null }); removed += 1; }
      return removed;
    },

    /** What the data export of one customer holds from the contact center. */
    exportForCustomer(businessId, customer) {
      const calls = callIdsOf(businessId, customer);
      return {
        notes: db.table('agent_notes').find((x) => x.business_id === businessId && (x.customer_id === customer.id || calls.has(x.call_id))).map((n) => ({ callId: n.call_id, body: n.body, writtenAt: n.created_at })),
        dispositions: db.table('call_dispositions').find((x) => x.business_id === businessId && calls.has(x.call_id)).map((r) => ({ callId: r.call_id, code: r.code, category: r.category, note: r.note, recordedAt: r.created_at })),
      };
    },

    // hooks used by the agents module and the call flows
    orderCandidates: skills.orderCandidates,
    queueBegin: queue.begin, queueTurn: queue.turn, onTransferEnded: queue.onTransferEnded, whisperFor: queue.whisperFor,
    dispositionPending: dispositions.pendingFor,
  };
}
