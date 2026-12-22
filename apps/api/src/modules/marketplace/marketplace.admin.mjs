import { AppError, LISTING_CATEGORIES, MARKET_LIMITS, marketKit } from '../../common/platform.mjs';

/**
 * Review and moderation by the platform team (permission platform.marketplace.manage). A public version is approved or rejected after the reviewer has read its wording and its
 * scan result; a listing can be delisted or featured; a review can be hidden; a report is dismissed or acted on. Every decision is written to the platform audit chain and the
 * publisher's workspace is told.
 */
export function createMarketplaceAdmin(core, shared) {
  const { db, services } = core;
  const { listings, versions, reviews, reports, now, publicListing, versionView, wordingOf, getListing, latestPublished } = shared;
  const adminListing = (l) => ({ ...publicListing(l, l.publisher_business_id), publisherBusinessId: l.publisher_business_id, hiddenForReports: l.hidden_for_reports, openReports: l.open_report_count, decidedAt: l.decided_at });

  async function tellPublisher(listing, title, body, severity = 'info') {
    if (!listing.publisher_business_id) return;
    await services.notifications.notify({ businessId: listing.publisher_business_id, kind: 'workflow', severity, title, body, link: '#/workflows', roles: ['business_owner', 'business_admin'], sourceType: 'marketplace_listing', sourceRef: listing.id }).catch(() => null);
  }

  const queueItem = (v) => {
    const l = listings.get(v.listing_id); const base = latestPublished(l.id);
    return { versionId: v.id, version: v.version, listing: adminListing(l), submittedAt: v.created_at, changelog: v.changelog, boxCount: v.box_count, requirements: v.requirements, scanClean: Boolean(v.scan?.clean),
      wording: wordingOf(l.kind, v.definition), differences: l.kind === 'workflow' && base ? marketKit.diffDefinitions(base.definition, v.definition) : null };
  };

  return {
    queue() {
      const waiting = versions.find((v) => v.status === 'in_review').sort((a, b) => a.created_at.localeCompare(b.created_at)).map(queueItem);
      const hidden = listings.find((l) => l.hidden_for_reports && l.status === 'published').map(adminListing);
      return { waiting, hidden, openReports: reports.find((r) => r.status === 'open').length };
    },

    /** @param {any} [options] */
    list({ status } = {}) {
      const rows = listings.find((l) => !status || l.status === status).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return { items: rows.map(adminListing), categories: LISTING_CATEGORIES };
    },

    get(listingId) {
      const l = getListing(listingId);
      return { listing: adminListing(l), versions: versions.find((v) => v.listing_id === l.id).sort((a, b) => b.version - a.version).map((v) => ({ ...versionView(v), wording: wordingOf(l.kind, v.definition) })),
        reports: reports.find((r) => r.listing_id === l.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((r) => ({ id: r.id, reason: r.reason, detail: r.detail, status: r.status, createdAt: r.created_at, resolutionNote: r.resolution_note })),
        reviews: reviews.find((r) => r.listing_id === l.id).map((r) => ({ id: r.id, rating: r.rating, text: r.body, status: r.status, hiddenReason: r.hidden_reason, updatedAt: r.updated_at })) };
    },

    async decide({ actor, listingId, versionId, decision, note }) {
      const l = getListing(listingId); const v = versions.get(versionId);
      if (!v || v.listing_id !== l.id) throw new AppError('NOT_FOUND', 'Version not found');
      if (v.status !== 'in_review') throw new AppError('CONFLICT', 'This version has already been decided');
      if (decision === 'reject' && !note?.trim()) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'note', message: 'Tell the publisher why the version was rejected' }] });
      if (decision === 'approve' && !v.scan?.clean) throw new AppError('CONFLICT', 'The scan found private data in this version. Reject it');
      const out = await db.transaction(async () => {
        const stamp = now();
        if (decision === 'approve') {
          versions.update(v.id, { status: 'published', published_at: stamp, decided_by: actor.id, decided_at: stamp, decision_note: note?.trim() || null });
          listings.update(l.id, { status: l.status === 'delisted' ? 'delisted' : 'published', latest_version: Math.max(l.latest_version, v.version), published_at: l.published_at ?? stamp, decided_by: actor.id, decided_at: stamp, decision_note: null, updated_at: stamp });
        } else {
          versions.update(v.id, { status: 'rejected', decided_by: actor.id, decided_at: stamp, decision_note: note.trim() });
          const stillLive = Boolean(latestPublished(l.id));
          listings.update(l.id, { status: stillLive ? l.status : 'rejected', decided_by: actor.id, decided_at: stamp, decision_note: stillLive ? l.decision_note : note.trim(), updated_at: stamp });
        }
        await services.audit.record({ actor: { userId: actor.id }, action: decision === 'approve' ? 'admin.marketplace.approved' : 'admin.marketplace.rejected', targetType: 'marketplace_listing', targetId: l.id, metadata: { version: v.version, publisherBusinessId: l.publisher_business_id } });
        return adminListing(listings.get(l.id));
      });
      await tellPublisher(l, decision === 'approve' ? `Your listing "${l.title}" was approved` : `Your listing "${l.title}" was not approved`, decision === 'approve' ? `Version ${v.version} is now available in the marketplace.` : `Version ${v.version}: ${note.trim()}`, decision === 'approve' ? 'info' : 'warning');
      return { listing: out };
    },

    async setDelisted({ actor, listingId, delist, note }) {
      const l = getListing(listingId);
      if (delist && !note?.trim()) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'note', message: 'Tell the publisher why the listing was delisted' }] });
      if (l.publisher_type === 'platform' && delist) throw new AppError('CONFLICT', 'Official listings are managed by deployment, not delisted here');
      const out = await db.transaction(async () => {
        const stamp = now();
        if (delist) listings.update(l.id, { status: 'delisted', delisted_at: stamp, decided_by: actor.id, decided_at: stamp, decision_note: note.trim(), updated_at: stamp });
        else listings.update(l.id, { status: latestPublished(l.id) ? 'published' : 'in_review', delisted_at: null, hidden_for_reports: false, decision_note: null, updated_at: stamp });
        await services.audit.record({ actor: { userId: actor.id }, action: delist ? 'admin.marketplace.delisted' : 'admin.marketplace.restored', targetType: 'marketplace_listing', targetId: l.id, metadata: { publisherBusinessId: l.publisher_business_id } });
        return adminListing(listings.get(l.id));
      });
      if (delist) await tellPublisher(l, `Your listing "${l.title}" was delisted`, note.trim(), 'warning');
      return { listing: out };
    },

    async feature({ actor, listingId, featured }) {
      const l = getListing(listingId);
      if (l.status !== 'published') throw new AppError('CONFLICT', 'Only a published listing can be featured');
      return db.transaction(async () => {
        listings.update(l.id, { featured, updated_at: now() });
        await services.audit.record({ actor: { userId: actor.id }, action: 'admin.marketplace.featured', targetType: 'marketplace_listing', targetId: l.id, metadata: { featured } });
        return { listing: adminListing(listings.get(l.id)) };
      });
    },

    async hideReview({ actor, reviewId, reason }) {
      const r = reviews.get(reviewId); if (!r) throw new AppError('NOT_FOUND', 'Review not found');
      if (r.status === 'hidden') throw new AppError('CONFLICT', 'This review is already hidden');
      return db.transaction(async () => {
        const l = getListing(r.listing_id);
        reviews.update(r.id, { status: 'hidden', hidden_reason: reason.trim(), hidden_by: actor.id, updated_at: now() });
        listings.update(l.id, { rating_sum: l.rating_sum - r.rating, rating_count: l.rating_count - 1 });
        await services.audit.record({ actor: { userId: actor.id }, action: 'admin.marketplace.review_hidden', targetType: 'marketplace_review', targetId: r.id, metadata: { listingId: l.id } });
        return { hidden: true };
      });
    },

    reports({ status = 'open' } = {}) {
      return { items: reports.find((r) => r.status === status).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((r) => { const l = listings.get(r.listing_id); return { id: r.id, reason: r.reason, detail: r.detail, status: r.status, createdAt: r.created_at, listing: l ? adminListing(l) : null }; }) };
    },

    async resolveReport({ actor, reportId, resolution, note, delist = false }) {
      const r = reports.get(reportId); if (!r) throw new AppError('NOT_FOUND', 'Report not found');
      if (r.status !== 'open') throw new AppError('CONFLICT', 'This report is already resolved');
      if (delist && !note?.trim()) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'note', message: 'Tell the publisher why the listing was delisted' }] });
      const l = getListing(r.listing_id);
      await db.transaction(async () => {
        const stamp = now();
        reports.update(r.id, { status: resolution, resolved_by: actor.id, resolved_at: stamp, resolution_note: note?.trim() || null });
        const open = reports.find((x) => x.listing_id === l.id && x.status === 'open');
        listings.update(l.id, { open_report_count: open.length, ...(open.length === 0 ? { hidden_for_reports: false } : {}) });
        await services.audit.record({ actor: { userId: actor.id }, action: 'admin.marketplace.report_resolved', targetType: 'marketplace_report', targetId: r.id, metadata: { listingId: l.id, resolution } });
      });
      if (delist) await this.setDelisted({ actor, listingId: l.id, delist: true, note });
      return { resolved: true };
    },
    limits: MARKET_LIMITS,
  };
}
