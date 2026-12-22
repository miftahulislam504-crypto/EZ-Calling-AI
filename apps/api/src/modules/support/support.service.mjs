import { AppError, SUPPORT_AUTO_CLOSE_DAYS, SUPPORT_CATEGORIES, SUPPORT_FIRST_RESPONSE_HOURS, newId } from '../../common/platform.mjs';

/**
 * Customer support (plan section 2.4): a business asks the platform for help, a platform administrator answers. Each request has a number, a category,
 * a priority and a first-response target (halved on plans with priority support). Internal notes are visible to the platform only. Nothing here gives
 * the platform access to a workspace's data: the business describes the problem and links the call or invoice it is about.
 */
export function createSupportService(core) {
  const { db, clock, config, services } = core;
  const requests = db.table('support_requests');
  const messages = db.table('support_messages');
  const settings = db.table('platform_settings');
  const now = () => clock.now().toISOString();
  const businessName = (id) => services.businesses.get(id)?.name ?? null;

  const nextNumber = () => {
    const row = settings.get('support');
    const seq = (row?.value?.seq ?? 0) + 1;
    if (row) settings.update('support', { value: { seq }, updated_at: now() }); else settings.insert({ id: 'support', value: { seq }, updated_by: null, updated_at: now() });
    return `SUP-${String(seq).padStart(6, '0')}`;
  };
  const slaMs = (businessId, priority) => {
    const sub = services.billing.subscriptions.row(businessId);
    const plan = sub ? services.billing.plans.get(sub.plan_id) : null;
    return SUPPORT_FIRST_RESPONSE_HOURS[priority] * 3_600_000 * (plan?.features?.priority_support ? 0.5 : 1);
  };
  const publicRequest = (r, { internal = false } = {}) => ({
    id: r.id, number: r.number, subject: r.subject, category: r.category, categoryLabel: SUPPORT_CATEGORIES[r.category], priority: r.priority, status: r.status, relatedType: r.related_type, relatedRef: r.related_ref,
    createdAt: r.created_at, lastActivityAt: r.last_activity_at, firstResponseDueAt: r.first_response_due_at, firstRespondedAt: r.first_responded_at, resolvedAt: r.resolved_at, closedAt: r.closed_at,
    satisfaction: r.satisfaction, satisfactionNote: r.satisfaction_note, createdBy: services.users.get(r.created_by)?.name ?? null,
    firstResponseOverdue: !r.first_responded_at && !['resolved', 'closed'].includes(r.status) && r.first_response_due_at <= now(),
    ...(internal ? { businessId: r.business_id, businessName: businessName(r.business_id), assignedTo: r.assigned_to, assignedName: r.assigned_to ? services.users.get(r.assigned_to)?.name ?? null : null } : {}),
  });
  const publicMessage = (m) => ({ id: m.id, authorKind: m.author_kind, author: m.author_kind === 'system' ? 'System' : services.users.get(m.author_user_id)?.name ?? 'Unknown', internal: m.internal, body: m.body, createdAt: m.created_at });
  const thread = (id, { internal }) => messages.find((m) => m.request_id === id && (internal || !m.internal)).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(publicMessage);
  const owned = (businessId, id) => { const r = requests.get(id); if (!r || r.business_id !== businessId) throw new AppError('NOT_FOUND', 'Support request not found'); return r; };
  const touch = (id, patch) => requests.update(id, { last_activity_at: now(), updated_at: now(), ...patch });

  const service = {
    publicRequest,
    categories: SUPPORT_CATEGORIES,
    /** @param {any} businessId @param {any} [options] */
    list: (businessId, { status } = {}) => requests.find((r) => r.business_id === businessId && (!status || r.status === status)).sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at)).map((r) => publicRequest(r)),
    get(businessId, id) { const r = owned(businessId, id); return { request: publicRequest(r), messages: thread(id, { internal: false }) }; },

    async create({ businessId, user, subject, category, priority = 'normal', body, relatedType = null, relatedRef = null }) {
      if (!SUPPORT_CATEGORIES[category]) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'category', message: 'is not a known category' }] });
      const row = await db.transaction(async () => {
        const stamp = now();
        const r = requests.insert({ id: newId(), business_id: businessId, number: nextNumber(), subject: subject.trim(), category, priority, status: 'waiting_on_platform', created_by: user.id, assigned_to: null, related_type: relatedType, related_ref: relatedRef, first_response_due_at: new Date(clock.nowMs() + slaMs(businessId, priority)).toISOString(), first_responded_at: null, last_activity_at: stamp, last_customer_message_at: stamp, resolved_at: null, closed_at: null, satisfaction: null, satisfaction_note: null, created_at: stamp, updated_at: stamp });
        messages.insert({ id: newId(), business_id: businessId, request_id: r.id, author_user_id: user.id, author_kind: 'customer', internal: false, body, created_at: stamp });
        await services.audit.record({ businessId, actor: { userId: user.id }, action: 'support.opened', targetType: 'support_request', targetId: r.id, metadata: { number: r.number, category, priority } });
        return r;
      });
      await services.mail.send({ to: config.saas.supportEmail, kind: 'support_opened', businessId, subject: `${row.number} ${row.subject}`, body: `${businessName(businessId)} opened a ${priority} support request in ${SUPPORT_CATEGORIES[category]}. Answer it in Platform administration.` });
      return publicRequest(row);
    },

    async reply({ businessId, id, user, body }) {
      return db.transaction(async () => {
        const r = owned(businessId, id);
        if (r.status === 'closed') throw new AppError('CONFLICT', 'This request is closed. Open a new one');
        const stamp = now();
        messages.insert({ id: newId(), business_id: businessId, request_id: id, author_user_id: user.id, author_kind: 'customer', internal: false, body, created_at: stamp });
        const row = touch(id, { status: 'waiting_on_platform', last_customer_message_at: stamp, resolved_at: null });
        return { request: publicRequest(row), messages: thread(id, { internal: false }) };
      });
    },

    async resolve({ businessId, id, user }) {
      return db.transaction(async () => {
        const r = owned(businessId, id);
        if (['resolved', 'closed'].includes(r.status)) throw new AppError('CONFLICT', 'This request is already resolved');
        messages.insert({ id: newId(), business_id: businessId, request_id: id, author_user_id: user.id, author_kind: 'system', internal: false, body: 'Marked as resolved by the customer.', created_at: now() });
        return publicRequest(touch(id, { status: 'resolved', resolved_at: now() }));
      });
    },

    async rate({ businessId, id, satisfaction, note }) {
      return db.transaction(async () => {
        const r = owned(businessId, id);
        if (!['resolved', 'closed'].includes(r.status)) throw new AppError('CONFLICT', 'Rate a request after it is resolved');
        return publicRequest(requests.update(id, { satisfaction, satisfaction_note: note ?? null, updated_at: now() }));
      });
    },

    // ---- platform side ------------------------------------------------------------------------------------------------------
    /** @param {any} [options] */
    queue({ status, priority, overdue, assignedTo } = {}) {
      return requests.find((r) => (!status || r.status === status) && (!priority || r.priority === priority) && (assignedTo === undefined || r.assigned_to === assignedTo) && (!status && !['closed'].includes(r.status) || Boolean(status)))
        .map((r) => publicRequest(r, { internal: true })).filter((r) => !overdue || r.firstResponseOverdue)
        .sort((a, b) => Number(b.firstResponseOverdue) - Number(a.firstResponseOverdue) || a.firstResponseDueAt.localeCompare(b.firstResponseDueAt));
    },
    getForAdmin(id) { const r = requests.get(id); if (!r) throw new AppError('NOT_FOUND', 'Support request not found'); return { request: publicRequest(r, { internal: true }), messages: thread(id, { internal: true }) }; },

    async adminReply({ id, user, body, internal = false, status }) {
      const next = await db.transaction(async () => {
        const r = requests.get(id);
        if (!r) throw new AppError('NOT_FOUND', 'Support request not found');
        if (r.status === 'closed') throw new AppError('CONFLICT', 'This request is closed');
        const stamp = now();
        messages.insert({ id: newId(), business_id: r.business_id, request_id: id, author_user_id: user.id, author_kind: 'platform', internal, body, created_at: stamp });
        const patch = internal ? {} : { status: status ?? 'waiting_on_customer', first_responded_at: r.first_responded_at ?? stamp, assigned_to: r.assigned_to ?? user.id };
        if (!internal && status === 'resolved') patch.resolved_at = stamp;
        const row = touch(id, patch);
        await services.audit.record({ businessId: r.business_id, actor: { userId: user.id }, action: internal ? 'admin.support.note' : 'admin.support.replied', targetType: 'support_request', targetId: id, metadata: { number: r.number } });
        return row;
      });
      if (!internal) {
        const requester = services.users.get(next.created_by);
        if (requester) await services.mail.send({ to: requester.email, kind: 'support_reply', businessId: next.business_id, subject: `${next.number} ${next.subject}`, body: `The support team replied to your request ${next.number}. Open Settings, Support in the dashboard to read the reply and answer.` });
        await services.notifications.notify({ businessId: next.business_id, kind: 'support_reply', severity: 'info', title: `Support replied: ${next.number}`, body: next.subject, link: '#/settings/support', roles: ['business_owner', 'business_admin'], sourceType: 'support_request', sourceRef: `${next.id}:${next.last_activity_at}` });
      }
      return { request: publicRequest(next, { internal: true }), messages: thread(id, { internal: true }) };
    },

    async adminUpdate({ id, user, assignedTo, priority, status }) {
      return db.transaction(async () => {
        const r = requests.get(id);
        if (!r) throw new AppError('NOT_FOUND', 'Support request not found');
        const patch = {};
        if (assignedTo !== undefined) patch.assigned_to = assignedTo;
        if (priority) { patch.priority = priority; if (!r.first_responded_at) patch.first_response_due_at = new Date(Date.parse(r.created_at) + slaMs(r.business_id, priority)).toISOString(); }
        if (status) { patch.status = status; if (status === 'resolved') patch.resolved_at = now(); if (status === 'closed') patch.closed_at = now(); }
        const row = touch(id, patch);
        await services.audit.record({ businessId: r.business_id, actor: { userId: user.id }, action: 'admin.support.updated', targetType: 'support_request', targetId: id, metadata: { number: r.number, ...patch } });
        return publicRequest(row, { internal: true });
      });
    },

    /** Resolved requests close by themselves after a week with no new message. */
    async autoClose() {
      const cutoff = new Date(clock.nowMs() - SUPPORT_AUTO_CLOSE_DAYS * 86_400_000).toISOString();
      return db.transaction(async () => { let n = 0; for (const r of requests.find((x) => x.status === 'resolved' && x.last_activity_at < cutoff)) { requests.update(r.id, { status: 'closed', closed_at: now(), updated_at: now() }); n += 1; } return n; });
    },
    async start() { core.queue.process('support.maintenance', async () => { await service.autoClose(); }); await core.queue.repeat('support.maintenance', 3_600_000); },
  };
  return service;
}
