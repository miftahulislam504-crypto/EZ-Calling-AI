import { AppError, checkPasswordPolicy, hashPassword, newId, PASSWORD_POLICY } from '../../common/platform.mjs';
import { clampLimit, decodeCursor, encodeCursor } from '../../common/pagination.mjs';
import { normalizeEmail } from '../../common/email.mjs';


export function createUsersService({ db, clock, config }) {
  const table = db.table('users');
  const now = () => clock.now().toISOString();

  const service = {
    get: (id) => table.get(id),
    findByEmail: (email) => table.findOne((u) => u.email_normalized === normalizeEmail(email)),
    count: () => table.count(),
    countActiveSuperAdmins: () => table.count((u) => u.platform_role === 'super_admin' && u.status === 'active'),

    assertPasswordAcceptable(password, { email, name }) {
      const problems = checkPasswordPolicy(password, { email, name, minLength: PASSWORD_POLICY.minLength, maxLength: PASSWORD_POLICY.maxLength });
      if (problems.length) throw new AppError('VALIDATION_FAILED', undefined, { details: problems.map((message) => ({ path: 'password', message })) });
    },

    hash: (password) => hashPassword(password, { N: config.auth.scryptN }),

    /** Create an account. Must run inside a transaction (callers wrap it together with their audit entry). */
    async create({ email, name, password, platformRole = null, mustChangePassword = false }) {
      service.assertPasswordAcceptable(password, { email, name });
      if (service.findByEmail(email)) throw new AppError('CONFLICT', 'An account with this email already exists');
      const stamp = now();
      return table.insert({
        id: newId(), email: email.trim(), email_normalized: normalizeEmail(email), name, password_hash: await service.hash(password),
        platform_role: platformRole, status: 'active', must_change_password: mustChangePassword, email_verified_at: null,
        password_changed_at: stamp, last_login_at: null, created_at: stamp, updated_at: stamp,
      });
    },

    update: (id, patch) => table.update(id, { ...patch, updated_at: now() }),

    /** @param {{ limit?: number, cursor?: string, search?: string }} [query] */
    list({ limit, cursor, search } = {}) {
      const size = clampLimit(limit);
      const after = decodeCursor(cursor);
      let rows = table.find().sort((a, b) => (a.created_at + a.id).localeCompare(b.created_at + b.id));
      if (search) { const s = search.toLowerCase(); rows = rows.filter((u) => u.email_normalized.includes(s) || u.name.toLowerCase().includes(s)); }
      if (after?.k) rows = rows.filter((u) => (u.created_at + u.id) > after.k);
      const page = rows.slice(0, size);
      return { items: page, nextCursor: rows.length > size ? encodeCursor({ k: page[page.length - 1].created_at + page[page.length - 1].id }) : null };
    },

    toPublic: (u) => ({
      id: u.id, email: u.email, name: u.name, platformRole: u.platform_role, status: u.status,
      mustChangePassword: u.must_change_password, createdAt: u.created_at, lastLoginAt: u.last_login_at,
    }),
  };
  return service;
}
