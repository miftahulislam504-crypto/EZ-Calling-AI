import { AppError, aiAgent, newId } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';

const { KNOWLEDGE_LIMITS, banglaShare, buildIndex, redactSecrets, search } = aiAgent;

/**
 * Approved business knowledge (plan 5.4: no policy answer without an approved source). An article is written in Bangla by the business, starts as a
 * draft, and the agent may use it only once a person approves it. Editing an approved article puts it back to draft, so the agent never reads out text
 * nobody approved. The agent quotes the article it found; it never adds to it.
 */
export function createAiKnowledgeService(core) {
  const { db, clock, services } = core;
  const table = db.table('ai_knowledge_articles');
  const now = () => clock.now().toISOString();
  const cache = new Map(); // `${businessId}:${environment}` -> { stamp, index }

  const toPublic = (a) => ({ id: a.id, environment: a.environment, title: a.title, body: a.body, category: a.category, keywords: a.keywords, status: a.status, version: a.version, approvedAt: a.approved_at, approvedBy: a.approved_by, updatedAt: a.updated_at, createdAt: a.created_at });
  const own = (businessId, id) => { const a = table.get(id); if (!a || a.business_id !== businessId) throw new AppError('NOT_FOUND', 'Article not found'); return a; };

  function check({ title, body, keywords }) {
    const details = [];
    if (!title || title.length > KNOWLEDGE_LIMITS.maxTitle) details.push({ path: 'title', message: `Write a title of up to ${KNOWLEDGE_LIMITS.maxTitle} characters` });
    if (!body || body.length > KNOWLEDGE_LIMITS.maxBody) details.push({ path: 'body', message: `Write the answer in up to ${KNOWLEDGE_LIMITS.maxBody} characters` });
    if (/[{}]/.test(`${title}${body}`)) details.push({ path: 'body', message: 'Remove the curly braces; they are not spoken' });
    if (banglaShare(`${title} ${body}`) < 0.6) details.push({ path: 'body', message: 'Write the article in Bangla. The assistant speaks Bangla only' });
    if (redactSecrets(`${title} ${body}`).found.length) details.push({ path: 'body', message: 'This looks like it contains a number or code that must stay private (a card, a one-time code, a password). Remove it' });
    if ((keywords ?? []).length > KNOWLEDGE_LIMITS.maxKeywords || (keywords ?? []).some((k) => typeof k !== 'string' || k.length > 40)) details.push({ path: 'keywords', message: `Use at most ${KNOWLEDGE_LIMITS.maxKeywords} words or short phrases of up to 40 characters` });
    if (details.length) throw new AppError('VALIDATION_FAILED', undefined, { details });
  }

  const service = {
    toPublic, limits: KNOWLEDGE_LIMITS,
    list(businessId, query = {}) {
      const term = query.search?.toLowerCase();
      const rows = table.find((a) => a.business_id === businessId && (!query.environment || a.environment === query.environment) && (!query.status || a.status === query.status) && (!term || `${a.title} ${a.body}`.toLowerCase().includes(term)));
      const page = paginateNewest(rows, query, (r) => r.updated_at);
      const all = table.find((a) => a.business_id === businessId && (!query.environment || a.environment === query.environment));
      return { items: page.items.map(toPublic), nextCursor: page.nextCursor, counts: { draft: all.filter((a) => a.status === 'draft').length, approved: all.filter((a) => a.status === 'approved').length, archived: all.filter((a) => a.status === 'archived').length } };
    },
    async create({ businessId, environment, actorUser, title, body, category = null, keywords = [] }) {
      check({ title, body, keywords });
      return db.transaction(async () => {
        if (table.count((a) => a.business_id === businessId && a.environment === environment && a.status !== 'archived') >= KNOWLEDGE_LIMITS.maxArticles) throw new AppError('CONFLICT', `A workspace can keep ${KNOWLEDGE_LIMITS.maxArticles} articles. Archive one first`);
        if (table.findOne((a) => a.business_id === businessId && a.environment === environment && a.title === title)) throw new AppError('CONFLICT', 'An article with this title already exists');
        const stamp = now();
        const row = table.insert({ id: newId(), business_id: businessId, environment, title: title.trim(), body: body.trim(), category: category ? String(category).slice(0, 40) : null, keywords: keywords.map((k) => k.trim()).filter(Boolean), status: 'draft', version: 1, approved_by: null, approved_at: null, archived_at: null, created_by: actorUser.id, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'ai.knowledge.created', targetType: 'ai_knowledge_article', targetId: row.id, metadata: { environment } });
        return toPublic(row);
      });
    },
    async update({ businessId, actorUser, id, patch }) {
      return db.transaction(async () => {
        const a = own(businessId, id);
        if (a.status === 'archived') throw new AppError('CONFLICT', 'An archived article cannot be edited');
        const next = { title: patch.title ?? a.title, body: patch.body ?? a.body, keywords: patch.keywords ?? a.keywords, category: patch.category === undefined ? a.category : patch.category };
        check(next);
        const changed = next.title !== a.title || next.body !== a.body || JSON.stringify(next.keywords) !== JSON.stringify(a.keywords);
        const row = table.update(id, { ...next, ...(changed ? { status: 'draft', version: a.version + 1, approved_by: null, approved_at: null } : {}), updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'ai.knowledge.updated', targetType: 'ai_knowledge_article', targetId: id, metadata: { backToDraft: changed && a.status === 'approved' } });
        return toPublic(row);
      });
    },
    async approve({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const a = own(businessId, id);
        if (a.status === 'archived') throw new AppError('CONFLICT', 'An archived article cannot be approved');
        if (a.status === 'approved') return toPublic(a);
        check(a);
        const row = table.update(id, { status: 'approved', approved_by: actorUser.id, approved_at: now(), updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'ai.knowledge.approved', targetType: 'ai_knowledge_article', targetId: id, metadata: { version: a.version, authoredBySameUser: a.created_by === actorUser.id } });
        return toPublic(row);
      });
    },
    async archive({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const a = own(businessId, id);
        const row = table.update(id, { status: 'archived', archived_at: now(), updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'ai.knowledge.archived', targetType: 'ai_knowledge_article', targetId: id, metadata: { from: a.status } });
        return toPublic(row);
      });
    },
    approvedArticles: (businessId, environment) => table.find((a) => a.business_id === businessId && a.environment === environment && a.status === 'approved'),

    /** Approved articles only. Returns the passages that answer the question, best first, each with the article it came from. */
    search({ businessId, environment, query, minScore = 0.34, k = 3 }) {
      const approved = service.approvedArticles(businessId, environment);
      const key = `${businessId}:${environment}`; const stamp = approved.map((a) => `${a.id}:${a.version}`).sort().join('|');
      let entry = cache.get(key);
      if (!entry || entry.stamp !== stamp) { entry = { stamp, index: buildIndex(approved.map((a) => ({ id: a.id, title: a.title, body: a.body, category: a.category, keywords: a.keywords }))) }; cache.set(key, entry); }
      return search(entry.index, query, { k, minScore });
    },
  };
  return service;
}
