import { AppError, BUSINESS_TYPES, v } from '../../common/platform.mjs';

const text = (max) => v.optional(v.string({ min: 1, max }));
const file = v.object({ contentType: v.string({ max: 40 }), filename: v.string({ min: 1, max: 120 }), dataBase64: v.string({ min: 4, max: 900_000 }), kind: v.optional(v.string({ max: 40 })) });

export function onboardingRoutes({ services }) {
  const o = () => services.onboarding;
  const doc = v.object({ kind: v.string({ max: 40 }), filename: v.string({ min: 1, max: 120 }), contentType: v.string({ max: 40 }), dataBase64: v.string({ min: 4, max: 900_000 }) });
  void file;
  return [
    { method: 'GET', path: '/businesses/:businessId/onboarding', summary: 'Setup checklist: what is done and what stands between the workspace and live calls', tags: ['Onboarding'], permission: 'settings.read',
      async handler({ tenant }) { return { body: await o().checklist(tenant.businessId) }; } },
    { method: 'GET', path: '/businesses/:businessId/business-profile', summary: 'The business profile', tags: ['Onboarding'], permission: 'settings.read',
      async handler({ tenant }) { return { body: { profile: o().getProfile(tenant.businessId), businessTypes: BUSINESS_TYPES, locked: services.billing.mode() === 'saas' && o().latestVerification(tenant.businessId)?.status === 'approved' } }; } },
    { method: 'PUT', path: '/businesses/:businessId/business-profile', summary: 'Create or update the business profile', tags: ['Onboarding'], permission: 'business.update',
      body: v.object({ legalName: v.string({ min: 2, max: 160 }), tradeName: text(160), businessType: v.string({ max: 30 }), registrationNumber: text(60), taxId: text(60), websiteUrl: text(300), industry: text(80), country: v.optional(v.string({ min: 2, max: 2 })), addressLine: text(200), city: text(80), contactName: v.string({ min: 2, max: 120 }), contactEmail: v.email(), contactPhone: v.string({ min: 6, max: 30 }), expectedMonthlyCalls: v.optional(v.integer({ min: 0, max: 100_000_000 })), useCase: text(500) }),
      async handler({ auth, tenant, body }) { return { body: { profile: await o().saveProfile({ businessId: tenant.businessId, input: body, actor: auth.user }) } }; } },
    { method: 'GET', path: '/businesses/:businessId/branding', summary: 'Branding used in the dashboard header, invitations and invoices', tags: ['Onboarding'], permission: 'settings.read',
      async handler({ tenant }) { return { body: { branding: await o().getBranding(tenant.businessId) } }; } },
    { method: 'PUT', path: '/businesses/:businessId/branding', summary: 'Change the display name, accent colour, support contact or logo (plans with custom branding)', tags: ['Onboarding'], permission: 'business.update',
      body: v.object({ displayName: text(80), accentColor: text(7), supportEmail: v.optional(v.email()), supportPhone: text(30), logo: v.optional(file), removeLogo: v.optional(v.boolean()) }),
      async handler({ auth, tenant, body }) { return { body: { branding: await o().saveBranding({ businessId: tenant.businessId, input: body, actor: auth.user }) } }; } },
    { method: 'GET', path: '/businesses/:businessId/verification', summary: 'Business verification status and history', tags: ['Onboarding'], permission: 'settings.read',
      async handler({ tenant }) { return { body: o().verificationState(tenant.businessId) }; } },
    { method: 'POST', path: '/businesses/:businessId/verification', summary: 'Ask for business verification with supporting documents', tags: ['Onboarding'], permission: 'business.update',
      body: v.object({ documents: v.array(doc, { min: 1, max: 5 }) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { verification: await o().submitVerification({ businessId: tenant.businessId, documents: body.documents, actor: auth.user }) } }; } },
    { method: 'GET', path: '/businesses/:businessId/verification/:verificationId/documents/:documentId', summary: 'Download a document the business submitted', tags: ['Onboarding'], permission: 'business.update',
      async handler({ auth, tenant, params }) { return { body: await o().documentForOwner({ businessId: tenant.businessId, verificationId: params.verificationId, documentId: params.documentId, actor: auth.user }) }; } },
    { method: 'GET', path: '/businesses/:businessId/caller-ids', summary: 'Caller IDs and their approval status', tags: ['Onboarding'], permission: 'integrations.read',
      async handler({ tenant }) { return { body: { items: o().listCallerIds(tenant.businessId), required: services.billing.mode() === 'saas' } }; } },
    { method: 'POST', path: '/businesses/:businessId/caller-ids', summary: 'Ask for a caller ID to be approved for live calls', tags: ['Onboarding'], permission: 'integrations.manage',
      body: v.object({ callerId: v.string({ min: 6, max: 30 }), purposeNote: text(300), evidenceNote: text(500) }),
      async handler({ auth, tenant, body }) { return { status: 201, body: { callerId: await o().requestCallerId({ businessId: tenant.businessId, ...body, actor: auth.user }) } }; } },
    { method: 'DELETE', path: '/businesses/:businessId/caller-ids/:id', summary: 'Withdraw a caller ID request', tags: ['Onboarding'], permission: 'integrations.manage',
      async handler({ auth, tenant, params }) { return { body: await o().withdrawCallerId({ businessId: tenant.businessId, id: params.id, actor: auth.user }) }; } },

    // ---- platform administration ------------------------------------------------------------------------------------------
    { method: 'GET', path: '/admin/verifications', summary: 'Business verification requests', tags: ['Platform administration'], platformPermission: 'platform.verifications.review',
      query: v.object({ status: v.optional(v.string({ max: 20 })) }), async handler({ query }) { return { body: { items: o().queue({ status: query.status }) } }; } },
    { method: 'GET', path: '/admin/verifications/:id', summary: 'One verification request with the profile the business submitted', tags: ['Platform administration'], platformPermission: 'platform.verifications.review',
      async handler({ params }) { const r = o().getForReview(params.id); if (!r) throw new AppError('NOT_FOUND', 'Verification request not found'); return { body: { verification: r } }; } },
    { method: 'GET', path: '/admin/verifications/:id/documents/:documentId', summary: 'Download a submitted document (every download is recorded in the audit log)', tags: ['Platform administration'], platformPermission: 'platform.verifications.review',
      async handler({ auth, params }) { return { body: await o().documentForReview({ verificationId: params.id, documentId: params.documentId, actor: auth.user }) }; } },
    { method: 'POST', path: '/admin/verifications/:id/decision', summary: 'Start review, ask for more information, approve, reject or withdraw an approval', tags: ['Platform administration'], platformPermission: 'platform.verifications.review',
      body: v.object({ decision: v.oneOf(['in_review', 'needs_info', 'approved', 'rejected', 'revoked']), note: text(500), internalNote: text(500) }),
      async handler({ auth, params, body }) { return { body: { verification: await o().decideVerification({ id: params.id, ...body, actor: auth.user }) } }; } },
    { method: 'POST', path: '/admin/businesses/:targetBusinessId/provider-accounts', summary: 'Set up a platform-managed voice provider account for a workspace (plans without their own provider account). The webhook secret is returned once', tags: ['Platform administration'], platformPermission: 'platform.businesses.manage',
      body: v.object({ environment: v.oneOf(['test', 'live']), provider: v.string({ min: 2, max: 30 }), label: v.string({ min: 2, max: 60 }), callerId: v.optional(v.string({ min: 6, max: 30 })) }),
      async handler({ auth, params, body }) {
        if (!services.businesses.get(params.targetBusinessId)) throw new AppError('NOT_FOUND', 'Workspace not found');
        const out = await services.providers.create({ businessId: params.targetBusinessId, actorUser: auth.user, managed: true, ...body });
        await services.audit.record({ actor: { userId: auth.user.id }, action: 'admin.provider_account.provisioned', targetType: 'business', targetId: params.targetBusinessId, metadata: { provider: body.provider, environment: body.environment } });
        return { status: 201, body: out };
      } },
    { method: 'GET', path: '/admin/caller-ids', summary: 'Caller ID approval requests', tags: ['Platform administration'], platformPermission: 'platform.verifications.review',
      query: v.object({ status: v.optional(v.string({ max: 20 })) }), async handler({ query }) { return { body: { items: o().callerIdQueue({ status: query.status }) } }; } },
    { method: 'POST', path: '/admin/caller-ids/:id/decision', summary: 'Approve, reject or revoke a caller ID', tags: ['Platform administration'], platformPermission: 'platform.verifications.review',
      body: v.object({ decision: v.oneOf(['approved', 'rejected', 'revoked']), note: text(500) }),
      async handler({ auth, params, body }) { return { body: { callerId: await o().decideCallerId({ id: params.id, ...body, actor: auth.user }) } }; } },
  ];
}
