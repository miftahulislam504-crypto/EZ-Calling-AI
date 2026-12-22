import { newId } from '../../common/platform.mjs';

const RETENTION_DAYS = 30;
const SANDBOX_KEEP = 200;

/**
 * Outgoing email (invitations, email verification, password reset, invoices, decisions, support replies). Only the sandbox adapter exists:
 * it keeps the last messages in memory for tests and local work and sends nothing. A real adapter is registered with `registerAdapter` and
 * is called inline, because the row in the outbox keeps only a preview with every link removed; the full text, which may hold a one-time
 * link, is never stored. Mail problems never fail the request that asked for the mail.
 */
export function createMailService(core) {
  const { db, clock, metrics, logger, config } = core;
  const outbox = db.table('email_outbox');
  const now = () => clock.now().toISOString();
  const sent = metrics.counter('mail_total', 'Emails by kind and result', ['kind', 'result']);
  const inbox = [];
  const adapters = new Map();
  adapters.set('sandbox', {
    name: 'sandbox', live: false,
    async send(message) { inbox.push({ id: message.id, ...message, at: now() }); if (inbox.length > SANDBOX_KEEP) inbox.shift(); },
  });
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const preview = (body) => String(body).replace(/https?:\/\/\S+/g, '[link]').slice(0, 400);

  const service = {
    registerAdapter(adapter) { adapters.set(adapter.name, adapter); },
    activeAdapter: () => adapters.get(config.saas.mailAdapter) ?? adapters.get('sandbox'),
    isLive: () => Boolean(service.activeAdapter().live),

    async send({ to, kind, subject, body, businessId = null }) {
      const adapter = service.activeAdapter();
      const id = newId();
      const base = { id, business_id: businessId, to_email: String(to ?? '').slice(0, 254), kind, subject: String(subject).slice(0, 200), body_preview: preview(body), adapter: adapter.name, attempts: 0, last_error: null, created_at: now(), sent_at: null };
      if (!EMAIL.test(base.to_email)) { await db.transaction(async () => outbox.insert({ ...base, status: 'suppressed', last_error: 'invalid address' })); sent.inc({ kind, result: 'suppressed' }); return { sent: false, id }; }
      let row = await db.transaction(async () => outbox.insert({ ...base, status: 'queued' }));
      try {
        await adapter.send({ id, to: base.to_email, subject: base.subject, body: String(body), kind, businessId });
        row = await db.transaction(async () => outbox.update(id, { status: 'sent', attempts: 1, sent_at: now() }));
        sent.inc({ kind, result: 'sent' });
        return { sent: true, id };
      } catch (error) {
        logger.warn('mail delivery failed', { kind, err: error.message });
        await db.transaction(async () => outbox.update(id, { status: 'failed', attempts: 1, last_error: String(error.message).slice(0, 200) }));
        sent.inc({ kind, result: 'failed' });
        return { sent: false, id };
      } finally { void row; }
    },

    /** @param {any} [options] */
    list({ status, kind, limit = 100 } = {}) {
      return outbox.find((m) => (!status || m.status === status) && (!kind || m.kind === kind)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit)
        .map((m) => ({ id: m.id, businessId: m.business_id, to: m.to_email, kind: m.kind, subject: m.subject, preview: m.body_preview, status: m.status, adapter: m.adapter, lastError: m.last_error, createdAt: m.created_at, sentAt: m.sent_at }));
    },

    /** What the sandbox adapter received, full text included. Tests and local work only: never exposed in staging or production. */
    /** @param {any} [options] */
    sandboxInbox({ to } = {}) { return inbox.filter((m) => !to || m.to === to).slice().reverse(); },
    lastSandbox: (to, kind) => [...inbox].reverse().find((m) => m.to === to && (!kind || m.kind === kind)) ?? null,

    async purgeOld() {
      const cutoff = new Date(clock.nowMs() - RETENTION_DAYS * 86_400_000).toISOString();
      return db.transaction(async () => { let n = 0; for (const m of outbox.find((x) => x.created_at < cutoff)) { outbox.delete(m.id); n += 1; } return n; });
    },
  };
  return service;
}
