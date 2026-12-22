import { createHash } from 'node:crypto';
import { ACTIVE_VERIFICATION_STATUSES, AppError, BUSINESS_TYPES, ONBOARDING_STEPS, UPLOAD_LIMITS, VERIFICATION_DOCUMENT_KINDS, newId, normalizePhone } from '../../common/platform.mjs';

const MAGIC = { 'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-', 'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, 'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' };
const LOCKED_WHEN_VERIFIED = ['legal_name', 'business_type', 'registration_number', 'tax_id'];

/**
 * Self-service onboarding (plan section 2.4): the business profile, branding, business verification, caller ID approval and the setup checklist.
 * Verification is reviewed by a platform administrator; documents are kept in the private object store and shown only to the reviewer and the business.
 * On a private deployment nothing here is required and `isVerified` and `callerIdApproved` are always true.
 */
export function createOnboardingService(core) {
  const { db, clock, config, services, objectStore } = core;
  const profiles = db.table('business_profiles');
  const branding = db.table('business_branding');
  const verifications = db.table('business_verifications');
  const callerIds = db.table('caller_id_approvals');
  const now = () => clock.now().toISOString();
  const saas = () => config.saas.mode === 'saas';
  const ownerEmails = (businessId) => services.members.listForBusiness(businessId, { role: 'business_owner' }).map((m) => m.email).filter(Boolean);
  const businessName = (id) => services.businesses.get(id)?.name ?? 'your workspace';

  const publicProfile = (p) => p && ({ legalName: p.legal_name, tradeName: p.trade_name, businessType: p.business_type, registrationNumber: p.registration_number, taxId: p.tax_id, websiteUrl: p.website_url, industry: p.industry, country: p.country, addressLine: p.address_line, city: p.city, contactName: p.contact_name, contactEmail: p.contact_email, contactPhone: p.contact_phone, expectedMonthlyCalls: p.expected_monthly_calls, useCase: p.use_case, updatedAt: p.updated_at });
  const publicVerification = (r, { internal = false } = {}) => r && ({
    id: r.id, status: r.status, submittedAt: r.submitted_at, reviewedAt: r.reviewed_at, decisionNote: r.decision_note, profile: r.profile_snapshot,
    documents: (r.documents ?? []).map((d) => ({ id: d.id, kind: d.kind, filename: d.filename, contentType: d.contentType, byteSize: d.byteSize })),
    ...(internal ? { businessId: r.business_id, businessName: businessName(r.business_id), internalNote: r.internal_note, reviewedBy: r.reviewed_by } : {}),
  });
  const publicCallerId = (c, { internal = false } = {}) => ({ id: c.id, callerId: c.caller_id, status: c.status, purposeNote: c.purpose_note, evidenceNote: c.evidence_note, decisionNote: c.decision_note, createdAt: c.created_at, reviewedAt: c.reviewed_at, ...(internal ? { businessId: c.business_id, businessName: businessName(c.business_id) } : {}) });

  const decodeFile = (file, allowed, maxBytes, path) => {
    const bytes = Buffer.from(String(file.dataBase64 ?? ''), 'base64');
    if (!bytes.length) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path, message: 'is empty' }] });
    if (!allowed.includes(file.contentType)) throw new AppError('UNSUPPORTED_MEDIA_TYPE', `Use ${allowed.map((t) => t.split('/')[1]).join(', ')} files`);
    if (bytes.length > maxBytes) throw new AppError('PAYLOAD_TOO_LARGE', `Each file can be at most ${Math.floor(maxBytes / 1000)} KB`);
    if (!MAGIC[file.contentType](bytes)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path, message: 'does not look like the file type it says it is' }] });
    return bytes;
  };

  const service = {
    publicProfile, publicVerification, publicCallerId,
    profileRow: (businessId) => profiles.findOne((p) => p.business_id === businessId),
    latestVerification: (businessId) => verifications.find((r) => r.business_id === businessId).reverse().sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null,
    isVerified: (businessId) => !saas() || service.latestVerification(businessId)?.status === 'approved',
    callerIdApproved: (businessId, callerId) => !saas() || Boolean(callerIds.findOne((c) => c.business_id === businessId && c.caller_id === callerId && c.status === 'approved')),

    // ---- business profile -------------------------------------------------------------------------------------------------
    getProfile: (businessId) => publicProfile(service.profileRow(businessId)),
    async saveProfile({ businessId, input, actor }) {
      const phone = normalizePhone(input.contactPhone);
      if (!phone.valid) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'contactPhone', message: 'must be a valid phone number' }] });
      if (!BUSINESS_TYPES[input.businessType]) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'businessType', message: 'is not a known business type' }] });
      if (input.websiteUrl && !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(input.websiteUrl)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'websiteUrl', message: 'must start with http:// or https://' }] });
      return db.transaction(async () => {
        const existing = service.profileRow(businessId);
        const next = { legal_name: input.legalName.trim(), trade_name: input.tradeName ?? null, business_type: input.businessType, registration_number: input.registrationNumber ?? null, tax_id: input.taxId ?? null, website_url: input.websiteUrl ?? null, industry: input.industry ?? null, country: (input.country ?? 'BD').toUpperCase(), address_line: input.addressLine ?? null, city: input.city ?? null, contact_name: input.contactName.trim(), contact_email: input.contactEmail.trim(), contact_phone: phone.e164, expected_monthly_calls: input.expectedMonthlyCalls ?? null, use_case: input.useCase ?? null };
        if (existing && saas() && service.latestVerification(businessId)?.status === 'approved') {
          const changed = LOCKED_WHEN_VERIFIED.filter((k) => existing[k] !== next[k]);
          if (changed.length) throw new AppError('CONFLICT', 'The legal name, business type, registration number and tax ID are verified and locked. Open a support request to change them', { details: { locked: changed } });
        }
        const stamp = now();
        const row = existing ? profiles.update(existing.id, { ...next, updated_at: stamp }) : profiles.insert({ id: newId(), business_id: businessId, ...next, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: existing ? 'onboarding.profile.updated' : 'onboarding.profile.created', targetType: 'business_profile', targetId: row.id });
        return publicProfile(row);
      });
    },

    // ---- branding ---------------------------------------------------------------------------------------------------------
    async getBranding(businessId) {
      const row = branding.findOne((b) => b.business_id === businessId);
      let logoDataUrl = null;
      if (row?.logo_storage_key) { const f = await objectStore.get(row.logo_storage_key); if (f) logoDataUrl = `data:${f.contentType};base64,${f.buffer.toString('base64')}`; }
      return { displayName: row?.display_name ?? null, accentColor: row?.accent_color ?? null, supportEmail: row?.support_email ?? null, supportPhone: row?.support_phone ?? null, logoDataUrl, effectiveName: row?.display_name ?? businessName(businessId), updatedAt: row?.updated_at ?? null };
    },
    async saveBranding({ businessId, input, actor }) {
      services.billing.assertFeature(businessId, 'custom_branding');
      if (input.accentColor && !/^#[0-9a-fA-F]{6}$/.test(input.accentColor)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'accentColor', message: 'must look like #1a2b3c' }] });
      let logo = null;
      if (input.logo) {
        const bytes = decodeFile(input.logo, UPLOAD_LIMITS.logoTypes, UPLOAD_LIMITS.logoBytes, 'logo');
        const key = `branding/${businessId}/logo-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`;
        await objectStore.put(key, bytes, { contentType: input.logo.contentType });
        logo = { key, type: input.logo.contentType };
      }
      await db.transaction(async () => {
        const row = branding.findOne((b) => b.business_id === businessId);
        const patch = { display_name: input.displayName ?? row?.display_name ?? null, accent_color: input.accentColor ?? row?.accent_color ?? null, support_email: input.supportEmail ?? row?.support_email ?? null, support_phone: input.supportPhone ?? row?.support_phone ?? null, updated_by: actor.id, updated_at: now() };
        if (input.removeLogo) Object.assign(patch, { logo_storage_key: null, logo_content_type: null });
        if (logo) Object.assign(patch, { logo_storage_key: logo.key, logo_content_type: logo.type });
        if (row) branding.update(row.id, patch); else branding.insert({ id: newId(), business_id: businessId, logo_storage_key: logo?.key ?? null, logo_content_type: logo?.type ?? null, created_at: now(), ...patch });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'onboarding.branding.updated', targetType: 'business_branding', targetId: businessId, metadata: { logo: Boolean(logo), removedLogo: Boolean(input.removeLogo) } });
      });
      return service.getBranding(businessId);
    },

    // ---- verification -----------------------------------------------------------------------------------------------------
    verificationState(businessId) {
      const latest = service.latestVerification(businessId);
      return { required: saas(), status: !saas() ? 'not_required' : latest?.status ?? 'not_submitted', verified: service.isVerified(businessId), current: latest ? publicVerification(latest) : null, history: verifications.find((r) => r.business_id === businessId).reverse().sort((a, b) => b.created_at.localeCompare(a.created_at)).map((r) => publicVerification(r)), documentKinds: VERIFICATION_DOCUMENT_KINDS, limits: UPLOAD_LIMITS };
    },
    async submitVerification({ businessId, documents, actor }) {
      const profile = service.profileRow(businessId);
      if (!profile) throw new AppError('CONFLICT', 'Complete the business profile before asking for verification');
      if (documents.length > UPLOAD_LIMITS.documentsPerRequest) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'documents', message: `attach at most ${UPLOAD_LIMITS.documentsPerRequest} files` }] });
      const stored = [];
      for (const [i, d] of documents.entries()) {
        if (!VERIFICATION_DOCUMENT_KINDS[d.kind]) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: `documents.${i}.kind`, message: 'is not a known document type' }] });
        const bytes = decodeFile(d, UPLOAD_LIMITS.documentTypes, UPLOAD_LIMITS.documentBytes, `documents.${i}`);
        const id = newId();
        const key = `verification/${businessId}/${id}`;
        await objectStore.put(key, bytes, { contentType: d.contentType });
        stored.push({ id, kind: d.kind, filename: String(d.filename).replace(/[^\w. -]/g, '_').slice(0, 100), contentType: d.contentType, byteSize: bytes.length, storageKey: key, sha256: createHash('sha256').update(bytes).digest('hex') });
      }
      const row = await db.transaction(async () => {
        const latest = service.latestVerification(businessId);
        if (latest && ACTIVE_VERIFICATION_STATUSES.includes(latest.status) && latest.status !== 'needs_info') throw new AppError('CONFLICT', 'A verification request is already being reviewed');
        if (latest?.status === 'approved') throw new AppError('CONFLICT', 'The business is already verified');
        const stamp = now();
        if (latest?.status === 'needs_info') verifications.update(latest.id, { status: 'rejected', decision_note: `${latest.decision_note ?? ''} (replaced by a new submission)`.trim(), updated_at: stamp });
        const r = verifications.insert({ id: newId(), business_id: businessId, status: 'submitted', profile_snapshot: publicProfile(profile), documents: stored, submitted_by: actor.id, submitted_at: stamp, reviewed_by: null, reviewed_at: null, decision_note: null, internal_note: null, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'onboarding.verification.submitted', targetType: 'verification', targetId: r.id, metadata: { documents: stored.length } });
        return r;
      });
      await services.mail.send({ to: config.saas.supportEmail, kind: 'verification_submitted', businessId, subject: `Verification request: ${businessName(businessId)}`, body: `${businessName(businessId)} submitted a business verification request with ${stored.length} document(s). Review it in Platform administration.` });
      return publicVerification(row);
    },
    /** @param {any} [options] */
    queue: ({ status } = {}) => verifications.find((r) => !status || r.status === status).sort((a, b) => a.submitted_at.localeCompare(b.submitted_at)).map((r) => publicVerification(r, { internal: true })),
    getForReview: (id) => { const r = verifications.get(id); return r ? publicVerification(r, { internal: true }) : null; },
    async documentForReview({ verificationId, documentId, actor }) {
      const r = verifications.get(verificationId);
      const d = r?.documents.find((x) => x.id === documentId);
      if (!r || !d) throw new AppError('NOT_FOUND', 'Document not found');
      const f = await objectStore.get(d.storageKey);
      if (!f) throw new AppError('NOT_FOUND', 'The file is no longer stored');
      await services.audit.record({ businessId: r.business_id, actor: { userId: actor.id }, action: 'admin.verification.document_viewed', targetType: 'verification', targetId: r.id, metadata: { documentId, kind: d.kind } });
      return { filename: d.filename, contentType: d.contentType, byteSize: d.byteSize, dataBase64: f.buffer.toString('base64') };
    },
    async documentForOwner({ businessId, verificationId, documentId, actor }) {
      const r = verifications.get(verificationId);
      if (!r || r.business_id !== businessId) throw new AppError('NOT_FOUND', 'Document not found');
      return service.documentForReview({ verificationId, documentId, actor });
    },
    async decideVerification({ id, decision, note, internalNote, actor }) {
      const allowed = { in_review: ['submitted'], needs_info: ['submitted', 'in_review'], approved: ['submitted', 'in_review'], rejected: ['submitted', 'in_review', 'needs_info'], revoked: ['approved'] };
      if (!allowed[decision]) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'decision', message: 'is not a known decision' }] });
      if (['needs_info', 'rejected', 'revoked'].includes(decision) && !note) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'note', message: 'tell the business why' }] });
      const row = await db.transaction(async () => {
        const r = verifications.get(id);
        if (!r) throw new AppError('NOT_FOUND', 'Verification request not found');
        if (!allowed[decision].includes(r.status)) throw new AppError('CONFLICT', `A request that is ${r.status.replace('_', ' ')} cannot become ${decision.replace('_', ' ')}`);
        const updated = verifications.update(id, { status: decision, reviewed_by: actor.id, reviewed_at: now(), decision_note: note ?? r.decision_note, internal_note: internalNote ?? r.internal_note, updated_at: now() });
        await services.audit.record({ businessId: r.business_id, actor: { userId: actor.id }, action: `admin.verification.${decision}`, targetType: 'verification', targetId: id, metadata: { note: note ?? null } });
        await services.audit.record({ actor: { userId: actor.id }, action: `admin.verification.${decision}`, targetType: 'business', targetId: r.business_id });
        return updated;
      });
      if (decision !== 'in_review') {
        const text = { approved: 'Your business is verified. You can now create live API keys and a live voice provider account.', needs_info: `We need more information: ${note}`, rejected: `The verification was not approved: ${note}`, revoked: `Verification was withdrawn: ${note}` }[decision];
        for (const to of ownerEmails(row.business_id)) await services.mail.send({ to, kind: 'verification_decision', businessId: row.business_id, subject: `Business verification: ${decision.replace('_', ' ')}`, body: text });
        await services.notifications.notify({ businessId: row.business_id, kind: 'verification_decision', severity: decision === 'approved' ? 'info' : 'warning', title: `Business verification: ${decision.replace('_', ' ')}`, body: text, link: '#/settings/business', roles: ['business_owner', 'business_admin'], sourceType: 'verification', sourceRef: row.id });
      }
      return publicVerification(row, { internal: true });
    },

    // ---- caller ID approval -----------------------------------------------------------------------------------------------
    listCallerIds: (businessId) => callerIds.find((c) => c.business_id === businessId).reverse().sort((a, b) => b.created_at.localeCompare(a.created_at)).map((c) => publicCallerId(c)),
    async requestCallerId({ businessId, callerId, purposeNote, evidenceNote, actor }) {
      const phone = normalizePhone(callerId);
      if (!phone.valid) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'callerId', message: 'must be a valid phone number' }] });
      if (saas() && !service.isVerified(businessId)) throw new AppError('VERIFICATION_REQUIRED', 'Get the business verified before asking for a caller ID');
      const row = await db.transaction(async () => {
        const same = callerIds.findOne((c) => c.business_id === businessId && c.caller_id === phone.e164);
        if (same && ['pending', 'approved'].includes(same.status)) throw new AppError('CONFLICT', same.status === 'approved' ? 'This caller ID is already approved' : 'This caller ID is already waiting for review');
        const stamp = now();
        const r = same ? callerIds.update(same.id, { status: 'pending', purpose_note: purposeNote ?? null, evidence_note: evidenceNote ?? null, submitted_by: actor.id, reviewed_by: null, reviewed_at: null, decision_note: null, updated_at: stamp })
          : callerIds.insert({ id: newId(), business_id: businessId, caller_id: phone.e164, status: 'pending', purpose_note: purposeNote ?? null, evidence_note: evidenceNote ?? null, submitted_by: actor.id, reviewed_by: null, reviewed_at: null, decision_note: null, created_at: stamp, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'onboarding.caller_id.requested', targetType: 'caller_id', targetId: r.id, metadata: { callerId: phone.e164 } });
        return r;
      });
      await services.mail.send({ to: config.saas.supportEmail, kind: 'caller_id_submitted', businessId, subject: `Caller ID request: ${businessName(businessId)}`, body: `${businessName(businessId)} asked to use ${phone.e164} as a caller ID. Review it in Platform administration.` });
      return publicCallerId(row);
    },
    async withdrawCallerId({ businessId, id, actor }) {
      return db.transaction(async () => {
        const c = callerIds.get(id);
        if (!c || c.business_id !== businessId) throw new AppError('NOT_FOUND', 'Caller ID not found');
        callerIds.delete(id);
        await services.audit.record({ businessId, actor: { userId: actor.id }, action: 'onboarding.caller_id.withdrawn', targetType: 'caller_id', targetId: id, metadata: { callerId: c.caller_id } });
        return { removed: true };
      });
    },
    /** @param {any} [options] */
    callerIdQueue: ({ status } = {}) => callerIds.find((c) => !status || c.status === status).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((c) => publicCallerId(c, { internal: true })),
    async decideCallerId({ id, decision, note, actor }) {
      if (!['approved', 'rejected', 'revoked'].includes(decision)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'decision', message: 'must be approved, rejected or revoked' }] });
      if (decision !== 'approved' && !note) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'note', message: 'tell the business why' }] });
      const row = await db.transaction(async () => {
        const c = callerIds.get(id);
        if (!c) throw new AppError('NOT_FOUND', 'Caller ID request not found');
        if (decision === 'revoked' ? c.status !== 'approved' : c.status !== 'pending') throw new AppError('CONFLICT', `A caller ID that is ${c.status} cannot become ${decision}`);
        const r = callerIds.update(id, { status: decision, reviewed_by: actor.id, reviewed_at: now(), decision_note: note ?? null, updated_at: now() });
        await services.audit.record({ businessId: c.business_id, actor: { userId: actor.id }, action: `admin.caller_id.${decision}`, targetType: 'caller_id', targetId: id, metadata: { callerId: c.caller_id, note: note ?? null } });
        return r;
      });
      for (const to of ownerEmails(row.business_id)) await services.mail.send({ to, kind: 'caller_id_decision', businessId: row.business_id, subject: `Caller ID ${row.caller_id}: ${decision}`, body: decision === 'approved' ? `${row.caller_id} is approved for live calls.` : `${row.caller_id} was ${decision}: ${note}` });
      await services.notifications.notify({ businessId: row.business_id, kind: 'caller_id_decision', severity: decision === 'approved' ? 'info' : 'warning', title: `Caller ID ${row.caller_id}: ${decision}`, body: note ?? null, link: '#/settings/business', roles: ['business_owner', 'business_admin'], sourceType: 'caller_id', sourceRef: row.id });
      return publicCallerId(row, { internal: true });
    },

    // ---- setup checklist --------------------------------------------------------------------------------------------------
    /** Where the workspace stands on getting ready for live calls. Computed from real state, so it can never drift from what is actually configured. */
    async checklist(businessId) {
      const sub = await services.billing.ensure(businessId);
      const plan = services.billing.plans.get(sub.plan_id);
      const verification = service.verificationState(businessId);
      const approvedCallerId = callerIds.count((c) => c.business_id === businessId && c.status === 'approved') > 0;
      const liveProvider = db.table('provider_accounts').count((a) => a.business_id === businessId && a.environment === 'live' && a.status !== 'disabled') > 0;
      const testCall = db.table('calls').count((c) => c.business_id === businessId && c.environment === 'test') > 0;
      const done = {
        workspace: true, profile: Boolean(service.profileRow(businessId)), verification: verification.verified && saas() ? true : !saas(),
        plan: !saas() || (['active', 'past_due'].includes(sub.status) || (sub.status === 'trialing')) && plan.key !== 'internal' || plan.key === 'internal',
        website: services.websites.list(businessId).length > 0, provider: liveProvider, caller_id: !saas() || approvedCallerId, test_call: testCall,
        team: services.members.countForBusiness(businessId) > 1 || db.table('invitations').count((i) => i.business_id === businessId) > 0,
      };
      const detail = {
        verification: saas() ? verification.status : 'not_required', plan: saas() ? sub.status : 'not_required', caller_id: saas() ? (approvedCallerId ? 'approved' : 'none') : 'not_required',
      };
      const steps = ONBOARDING_STEPS.map((s) => ({ ...s, done: Boolean(done[s.id]), state: detail[s.id] ?? (done[s.id] ? 'done' : 'todo'), notRequired: !saas() && ['verification', 'plan', 'caller_id'].includes(s.id) }));
      const required = steps.filter((s) => s.required);
      return { mode: config.saas.mode, steps, percent: Math.round((steps.filter((s) => s.done).length / steps.length) * 100), readyForLive: required.every((s) => s.done), nextStep: steps.find((s) => !s.done && s.required)?.id ?? steps.find((s) => !s.done)?.id ?? null };
    },
  };
  return service;
}
