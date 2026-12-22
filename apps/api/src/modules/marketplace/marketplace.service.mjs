import { AppError, DEFAULT_PROMPT_TEXT, LISTING_CATEGORIES, LISTING_KINDS, MARKET_LIMITS, MARKET_RULES, PROMPT_SLOTS, languageByCode, languageKit, marketKit, newId, randomToken, semanticHash, sha256Hex } from '../../common/platform.mjs';
import { officialListings } from './marketplace.official.mjs';
import { createMarketplaceAdmin } from './marketplace.admin.mjs';

const OFFICIAL_NAME = 'EZ Calling AI';
const hashOf = (kind, definition) => (kind === 'workflow' ? semanticHash(definition) : sha256Hex(JSON.stringify(definition)));
const slotLabel = (key) => PROMPT_SLOTS.find((s) => s.key === key)?.label ?? key;
const languagesOfWorkflow = (definition) => ['bn', ...new Set((definition.nodes ?? []).flatMap((n) => Object.keys(n.config?.translations ?? {})))];

/**
 * The workflow marketplace (plan section 20 Phase 8, plan 4.6 "approved script templates").
 * Sharing: a business shares a published workflow or its Voice Studio wording for one language. Private data is scanned for, workspace settings are removed and listed as
 * requirements, and a public listing waits for the platform team before anyone can install it.
 * Installing: always a draft (a workflow draft or draft prompt versions). Nothing runs until the installing workspace tests and publishes it through its own checks.
 */
export function createMarketplaceService(core) {
  const { db, clock, services } = core;
  const listings = db.table('marketplace_listings'); const versions = db.table('marketplace_versions'); const installs = db.table('marketplace_installs');
  const reviews = db.table('marketplace_reviews'); const reports = db.table('marketplace_reports');
  const defs = db.table('workflow_definitions'); const defVersions = db.table('workflow_versions'); const scripts = db.table('voice_scripts');
  const now = () => clock.now().toISOString();

  // ---- shapes
  const rating = (l) => marketKit.ratingSummary(l.rating_sum, l.rating_count);
  const publicListing = (l, businessId = null) => {
    const mine = Boolean(businessId) && l.publisher_business_id === businessId;
    return {
      id: l.id, slug: l.slug, kind: l.kind, kindLabel: LISTING_KINDS[l.kind].label, title: l.title, summary: l.summary, description: l.description, category: l.category, categoryLabel: LISTING_CATEGORIES[l.category] ?? 'Other', tags: l.tags, languages: l.languages,
      purpose: l.purpose, visibility: l.visibility, status: l.status, latestVersion: l.latest_version, installCount: l.install_count, rating: rating(l), featured: l.featured,
      publisher: { name: l.publisher_name, official: l.publisher_type === 'platform' }, mine, shareCode: mine ? l.share_code : null, decisionNote: mine ? l.decision_note : null,
      createdAt: l.created_at, updatedAt: l.updated_at, publishedAt: l.published_at,
    };
  };
  const wordingOf = (kind, definition) => (kind === 'workflow'
    ? (definition.nodes ?? []).map((n) => ({ n, t: languageKit.translatableText(n) })).filter((x) => x.t).map(({ n, t }) => ({ nodeId: n.id, label: n.label, type: n.type, text: t.text, translations: n.config.translations ?? {} }))
    : Object.entries(definition.prompts ?? {}).map(([slot, text]) => ({ nodeId: slot, label: slotLabel(slot), type: 'prompt', text, translations: {} })));
  const versionView = (v, { full = false } = {}) => ({
    id: v.id, version: v.version, status: v.status, changelog: v.changelog, boxCount: v.box_count, requirements: v.requirements, parameters: v.parameters, createdAt: v.created_at, publishedAt: v.published_at, decisionNote: v.decision_note,
    ...(full ? { wording: null } : {}),
  });
  const latestPublished = (listingId) => versions.find((v) => v.listing_id === listingId && v.status === 'published').sort((a, b) => b.version - a.version)[0] ?? null;
  const getListing = (id) => { const l = listings.get(id); if (!l) throw new AppError('NOT_FOUND', 'Listing not found'); return l; };
  const canSee = (l, businessId, shareCode) => {
    if (l.publisher_business_id && l.publisher_business_id === businessId) return true;
    if (l.status !== 'published' || l.hidden_for_reports) return false;
    return l.visibility === 'public' || (Boolean(shareCode) && shareCode === l.share_code);
  };
  const visible = (id, businessId, shareCode) => { const l = getListing(id); if (!canSee(l, businessId, shareCode)) throw new AppError('NOT_FOUND', 'Listing not found'); return l; };
  const displayName = (businessId) => services.businesses.get(businessId)?.name ?? 'A business';

  const shared = { listings, versions, installs, reviews, reports, now, publicListing, versionView, wordingOf, getListing, latestPublished, hashOf, rating };
  const admin = createMarketplaceAdmin(core, shared);

  // ---- browsing
  /** @param {any} businessId @param {any} [options] */
  function browse(businessId, { q, kind, category, language, purpose, publisher, sort = 'popular', limit = MARKET_LIMITS.pageSize.default, offset = 0 } = {}) {
    const needle = q ? String(q).toLowerCase().trim() : '';
    let rows = listings.find((l) => (publisher === 'mine' ? l.publisher_business_id === businessId : l.status === 'published' && l.visibility === 'public' && !l.hidden_for_reports));
    if (publisher === 'official') rows = rows.filter((l) => l.publisher_type === 'platform'); else if (publisher === 'community') rows = rows.filter((l) => l.publisher_type === 'business');
    const base = rows;
    if (kind) rows = rows.filter((l) => l.kind === kind);
    if (category) rows = rows.filter((l) => l.category === category);
    if (language) rows = rows.filter((l) => l.languages.includes(language));
    if (purpose) rows = rows.filter((l) => l.purpose === purpose);
    if (needle) rows = rows.filter((l) => `${l.title} ${l.summary} ${l.description ?? ''} ${l.tags.join(' ')} ${l.publisher_name}`.toLowerCase().includes(needle));
    const byScore = (a, b) => rating(b).score - rating(a).score;
    rows = [...rows].sort(sort === 'newest' ? (a, b) => String(b.published_at ?? b.created_at).localeCompare(String(a.published_at ?? a.created_at))
      : sort === 'rating' ? (a, b) => byScore(a, b) || b.install_count - a.install_count
        : (a, b) => Number(b.featured) - Number(a.featured) || b.install_count - a.install_count || byScore(a, b));
    const count = (get) => { const m = new Map(); for (const l of base) for (const key of [].concat(get(l))) m.set(key, (m.get(key) ?? 0) + 1); return m; };
    const cats = count((l) => l.category); const langs = count((l) => l.languages); const kinds = count((l) => l.kind);
    return {
      items: rows.slice(offset, offset + limit).map((l) => publicListing(l, businessId)), total: rows.length, limit, offset,
      facets: { categories: Object.entries(LISTING_CATEGORIES).filter(([id]) => cats.has(id)).map(([id, label]) => ({ id, label, count: cats.get(id) })), languages: [...langs].map(([id, n]) => ({ id, label: languageByCode(id)?.label ?? id, count: n })), kinds: [...kinds].map(([id, n]) => ({ id, label: LISTING_KINDS[id].label, count: n })) },
      rules: MARKET_RULES,
    };
  }

  const installsOf = (businessId, listingId) => installs.find((i) => i.business_id === businessId && i.listing_id === listingId).sort((a, b) => b.installed_at.localeCompare(a.installed_at) || b.version - a.version);

  function detail(businessId, listingId, shareCode) {
    const l = visible(listingId, businessId, shareCode);
    const v = latestPublished(l.id) ?? (l.publisher_business_id === businessId ? versions.find((x) => x.listing_id === l.id).sort((a, b) => b.version - a.version)[0] : null);
    const mine = installsOf(businessId, l.id); const myReview = reviews.findOne((r) => r.listing_id === l.id && r.business_id === businessId);
    const latest = mine[0] ?? null;
    return {
      listing: publicListing(l, businessId),
      version: v ? { ...versionView(v), parameters: marketKit.parameterDefaults(v.definition, v.parameters), wording: wordingOf(l.kind, v.definition), scan: { clean: Boolean(v.scan?.clean) }, unofficialNotice: l.publisher_type !== 'platform' } : null,
      versions: versions.find((x) => x.listing_id === l.id && (x.status === 'published' || l.publisher_business_id === businessId)).sort((a, b) => b.version - a.version).map((x) => versionView(x)),
      installs: mine.map((i) => ({ id: i.id, version: i.version, environment: i.environment, workflowId: i.workflow_id, installedAt: i.installed_at, source: i.source })),
      updateAvailable: Boolean(latest && v && v.version > latest.version), myReview: myReview ? { rating: myReview.rating, text: myReview.body, status: myReview.status } : null,
      canReview: mine.length > 0 && l.publisher_business_id !== businessId, rules: MARKET_RULES,
    };
  }

  /** @param {any} businessId @param {any} listingId @param {any} [options] */
  function listReviews(businessId, listingId, { limit = 10, offset = 0, shareCode } = {}) {
    const l = visible(listingId, businessId, shareCode);
    const rows = reviews.find((r) => r.listing_id === l.id && r.status === 'visible').sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return { items: rows.slice(offset, offset + limit).map((r) => ({ id: r.id, rating: r.rating, text: r.body, updatedAt: r.updated_at, mine: r.business_id === businessId, verifiedInstall: true })), total: rows.length, rating: rating(l) };
  }

  // ---- installing
  async function runInstall({ businessId, actorUser, listing, version, environment, name, parameters = {}, source = 'install', previousInstallId = null }) {
    const base = version.definition;
    let result;
    if (listing.kind === 'workflow') {
      const applied = marketKit.applyParameters(base, version.parameters, parameters);
      if (applied.problems.length) throw new AppError('VALIDATION_FAILED', undefined, { details: applied.problems.map((message) => ({ path: 'parameters', message })) });
      const created = await services.workflows.createFromDefinition({ businessId, actorUser, environment, name: name?.trim() || listing.title, description: listing.summary, purpose: listing.purpose, definition: applied.definition, source: `market:${listing.slug}@${version.version}` });
      result = { workflowId: created.workflow.id, scriptIds: [], applied: applied.applied, workflow: created.workflow, validation: created.validation };
    } else {
      const language = base.language; services.languages.requireEnabled(businessId, language);
      if (Object.keys(parameters).length) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'parameters', message: 'A voice script pack has no settings' }] });
      const made = [];
      for (const slot of PROMPT_SLOTS) {
        const text = base.prompts[slot.key]; if (!text) continue;
        made.push(await services.voiceStudio.createVersion({ businessId, actorUser, slot: slot.key, language, text, mode: 'tts', note: `From the marketplace: ${listing.title}, version ${version.version}` }));
      }
      result = { workflowId: null, scriptIds: made.map((m) => m.id), applied: {}, workflow: null, validation: null, created: made.length };
    }
    const stamp = now();
    const row = await db.transaction(async () => {
      const first = !installs.findOne((i) => i.business_id === businessId && i.listing_id === listing.id);
      const r = installs.insert({ id: newId(), business_id: businessId, listing_id: listing.id, version_id: version.id, version: version.version, kind: listing.kind, environment: listing.kind === 'workflow' ? environment : 'workspace', workflow_id: result.workflowId, script_ids: result.scriptIds, parameters: result.applied, source, previous_install_id: previousInstallId, installed_by: actorUser.id, installed_at: stamp });
      if (first) listings.update(listing.id, { install_count: listing.install_count + 1 });
      await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: source === 'update' ? 'marketplace.updated' : 'marketplace.installed', targetType: 'marketplace_listing', targetId: listing.id, metadata: { slug: listing.slug, version: version.version, kind: listing.kind, workflowId: result.workflowId, environment: r.environment } });
      return r;
    });
    return {
      install: { id: row.id, version: row.version, environment: row.environment, installedAt: row.installed_at, source: row.source },
      workflow: result.workflow ? { id: result.workflow.id, name: result.workflow.name, environment: result.workflow.environment, status: result.workflow.status } : null,
      scriptsCreated: result.created ?? 0, applied: result.applied, requirements: version.requirements,
      validation: result.validation ? { ok: result.validation.ok, stats: result.validation.stats, issues: result.validation.issues.slice(0, 12) } : null,
      next: listing.kind === 'workflow' ? 'The workflow is a draft. Open it, fix anything listed above, run the simulation and publish it when you are happy with it.' : 'The prompts are drafts in Voice Studio. Listen to them and publish the ones you want.',
    };
  }

  async function install({ businessId, actorUser, listingId, versionId, shareCode, environment = 'test', name, parameters }) {
    const listing = visible(listingId, businessId, shareCode);
    if (listing.status !== 'published' && listing.publisher_business_id !== businessId) throw new AppError('CONFLICT', 'This listing cannot be installed right now');
    const version = versionId ? versions.get(versionId) : latestPublished(listing.id);
    if (!version || version.listing_id !== listing.id) throw new AppError('NOT_FOUND', 'Version not found');
    if (version.status !== 'published' && listing.publisher_business_id !== businessId) throw new AppError('CONFLICT', 'This version has not been approved');
    return runInstall({ businessId, actorUser, listing, version, environment, name, parameters });
  }

  async function update({ businessId, actorUser, installId, environment, name, parameters }) {
    const inst = installs.get(installId);
    if (!inst || inst.business_id !== businessId) throw new AppError('NOT_FOUND', 'Installation not found');
    const listing = getListing(inst.listing_id); const latest = latestPublished(listing.id);
    if (listing.status === 'delisted' || !latest) throw new AppError('CONFLICT', 'This listing is no longer available');
    if (latest.version <= inst.version) throw new AppError('CONFLICT', 'You already have the latest version');
    const from = versions.get(inst.version_id);
    const out = await runInstall({ businessId, actorUser, listing, version: latest, environment: environment ?? (inst.environment === 'workspace' ? 'test' : inst.environment), name: name?.trim() || `${listing.title} (version ${latest.version})`, parameters, source: 'update', previousInstallId: inst.id });
    return { ...out, differences: listing.kind === 'workflow' ? marketKit.diffDefinitions(from?.definition, latest.definition) : null, note: 'Your earlier copy was not changed. The new version is a separate draft.' };
  }

  function installsList(businessId) {
    const rows = installs.find((i) => i.business_id === businessId).sort((a, b) => b.installed_at.localeCompare(a.installed_at) || b.version - a.version);
    const seen = new Set();
    return rows.map((i) => {
      const l = listings.get(i.listing_id); const latest = l ? latestPublished(l.id) : null; const wf = i.workflow_id ? defs.get(i.workflow_id) : null;
      const newest = !seen.has(i.listing_id); seen.add(i.listing_id);
      return { id: i.id, listingId: i.listing_id, title: l?.title ?? 'Removed listing', slug: l?.slug ?? null, kind: i.kind, version: i.version, environment: i.environment, source: i.source, installedAt: i.installed_at,
        workflow: wf ? { id: wf.id, name: wf.name, status: wf.status, archived: Boolean(wf.archived_at) } : null, scriptsCreated: i.script_ids.length,
        latestVersion: latest?.version ?? i.version, updateAvailable: newest && Boolean(latest && latest.version > i.version) };
    });
  }

  // ---- sharing
  /** What would be shared, without sharing it: the scan, the settings that would be removed, and the problems. */
  function inspectSource({ businessId, kind, workflowId, language, parameters = [] }) {
    if (kind === 'workflow') {
      const d = workflowId ? defs.get(workflowId) : null;
      if (!d || d.business_id !== businessId) throw new AppError('NOT_FOUND', 'Workflow not found');
      const version = defVersions.find((x) => x.definition_id === d.id).sort((a, b) => b.version - a.version)[0] ?? null; // the newest published version, whether or not it is switched on
      if (!version) throw new AppError('CONFLICT', 'Publish the workflow first. Only a published version can be shared');
      const scan = marketKit.scanDefinition(version.definition); const portable = marketKit.makePortable(version.definition);
      const problems = marketKit.checkParameters(portable.definition, parameters, { max: MARKET_LIMITS.parameterMax });
      const size = JSON.stringify(portable.definition).length;
      if (size > MARKET_LIMITS.definitionMaxBytes) problems.push('The workflow is too large to share');
      return { kind, definition: portable.definition, requirements: portable.requirements, scan, problems, boxCount: portable.definition.nodes.length, languages: languagesOfWorkflow(portable.definition), purpose: d.purpose, sourceName: d.name, version: version.version };
    }
    const def = languageByCode(language);
    if (!def) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'language', message: 'choose a language of the platform' }] });
    services.languages.requireEnabled(businessId, language);
    const prompts = {}; const findings = [];
    for (const slot of PROMPT_SLOTS) {
      const row = scripts.findOne((s) => s.business_id === businessId && s.slot === slot.key && s.language === language && s.status === 'published');
      if (!row) continue; prompts[slot.key] = row.text;
      for (const f of marketKit.scanText(row.text)) findings.push({ nodeId: slot.key, field: slot.label, ...f });
    }
    const builtIn = (key) => (language === 'bn' ? DEFAULT_PROMPT_TEXT[key] : languageKit.PROMPT_PACKS[language]?.[key]);
    const problems = [];
    if (Object.entries(prompts).every(([k, t]) => t === builtIn(k))) problems.push('These prompts are the built-in wording. Change at least one before you share them');
    return { kind, definition: { language, prompts }, requirements: [], scan: { clean: findings.length === 0, findings }, problems, boxCount: Object.keys(prompts).length, languages: [language], purpose: 'transactional', sourceName: `${def.label} prompts`, version: null };
  }

  function check(input) {
    const src = inspectSource(input);
    return { ok: src.scan.clean && src.problems.length === 0, findings: src.scan.findings, requirements: src.requirements, problems: src.problems, boxCount: src.boxCount, languages: src.languages, purpose: src.purpose, sourceName: src.sourceName };
  }

  function guard(src, meta) {
    const problems = [...src.problems, ...marketKit.checkListingMeta(meta, MARKET_LIMITS)];
    if (!src.scan.clean) for (const f of src.scan.findings) problems.push(`${f.nodeId ? `Box ${f.nodeId}` : 'The text'}, ${f.field}: contains ${f.label}. Remove it before sharing`);
    if (problems.length) throw new AppError('VALIDATION_FAILED', undefined, { details: problems.map((message) => ({ path: 'listing', message })) });
  }

  async function createListing({ businessId, actorUser, kind, workflowId, language, title, summary, description, category, tags, visibility = 'public', parameters = [], changelog }) {
    if (listings.find((l) => l.publisher_business_id === businessId).length >= MARKET_LIMITS.maxListingsPerBusiness) throw new AppError('PLAN_LIMIT_REACHED', `A workspace can have at most ${MARKET_LIMITS.maxListingsPerBusiness} listings`);
    const cleanTags = marketKit.normalizeTags(tags, MARKET_LIMITS.tags);
    const src = inspectSource({ businessId, kind, workflowId, language, parameters });
    guard(src, { title, summary, description, tags: cleanTags });
    if (cleanTags.length < MARKET_LIMITS.tags.min) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'tags', message: `Add at least ${MARKET_LIMITS.tags.min} tags` }] });
    return db.transaction(async () => {
      const stamp = now(); const approved = visibility === 'unlisted';
      let slug = marketKit.slugify(title) || `listing-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`; let n = 2; const root = slug;
      while (listings.findOne((l) => l.slug === slug)) { slug = `${root}-${n}`; n += 1; }
      const row = listings.insert({
        id: newId(), slug, kind, publisher_type: 'business', publisher_business_id: businessId, publisher_name: displayName(businessId), title: title.trim(), summary: summary.trim(), description: description?.trim() || null, category, tags: cleanTags, languages: src.languages,
        purpose: src.purpose, visibility, share_code: visibility === 'unlisted' ? randomToken(9).replace(/[-_]/g, 'x') : null, status: approved ? 'published' : 'in_review', latest_version: approved ? 1 : 0, install_count: 0, rating_sum: 0, rating_count: 0, featured: false, open_report_count: 0,
        hidden_for_reports: false, decision_note: null, decided_by: null, decided_at: null, created_by: actorUser.id, created_at: stamp, updated_at: stamp, published_at: approved ? stamp : null, delisted_at: null,
      });
      versions.insert({ id: newId(), listing_id: row.id, version: 1, status: approved ? 'published' : 'in_review', definition: src.definition, parameters, requirements: src.requirements, scan: { clean: true }, hash: hashOf(kind, src.definition), changelog: changelog?.trim() || 'First release', box_count: src.boxCount, created_by: actorUser.id, created_at: stamp, decided_by: null, decided_at: null, decision_note: null, published_at: approved ? stamp : null });
      await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'marketplace.listing_created', targetType: 'marketplace_listing', targetId: row.id, metadata: { slug, kind, visibility } });
      return { listing: publicListing(row, businessId), message: approved ? 'Your listing is live for anyone with its share code.' : 'Your listing was sent to the platform team. You can follow its status under My listings.' };
    });
  }

  async function addVersion({ businessId, actorUser, listingId, workflowId, language, changelog, parameters }) {
    const l = getListing(listingId);
    if (l.publisher_business_id !== businessId) throw new AppError('NOT_FOUND', 'Listing not found');
    if (l.status === 'delisted') throw new AppError('CONFLICT', 'This listing is delisted');
    const all = versions.find((v) => v.listing_id === l.id);
    if (all.length >= MARKET_LIMITS.maxVersionsPerListing) throw new AppError('PLAN_LIMIT_REACHED', 'This listing has too many versions');
    if (all.some((v) => v.status === 'in_review')) throw new AppError('CONFLICT', 'A version of this listing is waiting for review. Wait for the decision first');
    const latest = latestPublished(l.id) ?? all.sort((a, b) => b.version - a.version)[0];
    const src = inspectSource({ businessId, kind: l.kind, workflowId, language: l.kind === 'script_pack' ? (language ?? latest.definition.language) : undefined, parameters: parameters ?? latest.parameters });
    guard(src, { title: l.title, summary: l.summary, description: l.description, tags: l.tags });
    const hash = hashOf(l.kind, src.definition);
    if (all.some((v) => v.hash === hash && v.status !== 'rejected')) throw new AppError('CONFLICT', 'This is the same as an existing version');
    return db.transaction(async () => {
      const stamp = now(); const approved = l.visibility === 'unlisted'; const number = Math.max(...all.map((v) => v.version)) + 1;
      versions.insert({ id: newId(), listing_id: l.id, version: number, status: approved ? 'published' : 'in_review', definition: src.definition, parameters: parameters ?? latest.parameters, requirements: src.requirements, scan: { clean: true }, hash, changelog: changelog?.trim() || `Version ${number}`, box_count: src.boxCount, created_by: actorUser.id, created_at: stamp, decided_by: null, decided_at: null, decision_note: null, published_at: approved ? stamp : null });
      const patch = { languages: [...new Set([...l.languages, ...src.languages])], updated_at: stamp, ...(approved ? { latest_version: number, status: 'published', published_at: l.published_at ?? stamp } : {}), ...(!approved && l.status === 'rejected' ? { status: 'in_review' } : {}) };
      listings.update(l.id, patch);
      await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'marketplace.version_created', targetType: 'marketplace_listing', targetId: l.id, metadata: { version: number } });
      return { listing: publicListing(listings.get(l.id), businessId), version: number, message: approved ? 'The new version is available.' : 'The new version was sent to the platform team. The current version stays available until it is approved.' };
    });
  }

  async function setDelisted({ businessId, actorUser, listingId, delist }) {
    const l = getListing(listingId);
    if (l.publisher_business_id !== businessId) throw new AppError('NOT_FOUND', 'Listing not found');
    return db.transaction(async () => {
      if (delist) {
        if (l.status === 'delisted') throw new AppError('CONFLICT', 'This listing is already delisted');
        listings.update(l.id, { status: 'delisted', delisted_at: now(), updated_at: now() });
      } else {
        if (l.status !== 'delisted') throw new AppError('CONFLICT', 'This listing is not delisted');
        if (l.decided_by && l.decision_note) throw new AppError('CONFLICT', 'The platform team delisted this listing. Contact support to ask for it to be restored');
        listings.update(l.id, { status: latestPublished(l.id) ? 'published' : 'in_review', delisted_at: null, updated_at: now() });
      }
      await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: delist ? 'marketplace.listing_delisted' : 'marketplace.listing_relisted', targetType: 'marketplace_listing', targetId: l.id, metadata: {} });
      return { listing: publicListing(listings.get(l.id), businessId) };
    });
  }

  function mine(businessId) {
    return { items: listings.find((l) => l.publisher_business_id === businessId).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((l) => ({
      ...publicListing(l, businessId), openReports: l.open_report_count, versions: versions.find((v) => v.listing_id === l.id).sort((a, b) => b.version - a.version).map((v) => versionView(v)),
    })), limit: MARKET_LIMITS.maxListingsPerBusiness };
  }

  // ---- reviews and reports
  async function review({ businessId, actorUser, listingId, rating: stars, text }) {
    const l = getListing(listingId);
    if (l.publisher_business_id === businessId) throw new AppError('CONFLICT', 'You cannot review your own listing');
    if (!installs.findOne((i) => i.business_id === businessId && i.listing_id === l.id)) throw new AppError('CONFLICT', 'Install this listing before you review it');
    if (stars < MARKET_LIMITS.rating.min || stars > MARKET_LIMITS.rating.max || !Number.isInteger(stars)) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'rating', message: 'must be a whole number from 1 to 5' }] });
    const found = text ? marketKit.scanText(text) : [];
    if (found.length) throw new AppError('VALIDATION_FAILED', undefined, { details: found.map((f) => ({ path: 'text', message: `The review contains ${f.label}. Remove it` })) });
    return db.transaction(async () => {
      const stamp = now(); const prev = reviews.findOne((r) => r.listing_id === l.id && r.business_id === businessId);
      if (prev) {
        reviews.update(prev.id, { rating: stars, body: text?.trim() || null, status: prev.status === 'hidden' ? 'hidden' : 'visible', updated_at: stamp });
        listings.update(l.id, { rating_sum: l.rating_sum - prev.rating + stars, updated_at: l.updated_at });
      } else {
        reviews.insert({ id: newId(), listing_id: l.id, business_id: businessId, rating: stars, body: text?.trim() || null, status: 'visible', hidden_reason: null, hidden_by: null, created_by: actorUser.id, created_at: stamp, updated_at: stamp });
        listings.update(l.id, { rating_sum: l.rating_sum + stars, rating_count: l.rating_count + 1, updated_at: l.updated_at });
      }
      await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'marketplace.reviewed', targetType: 'marketplace_listing', targetId: l.id, metadata: { rating: stars } });
      return { rating: rating(listings.get(l.id)) };
    });
  }

  async function removeReview({ businessId, actorUser, listingId }) {
    const l = getListing(listingId); const prev = reviews.findOne((r) => r.listing_id === l.id && r.business_id === businessId);
    if (!prev) throw new AppError('NOT_FOUND', 'You have not reviewed this listing');
    return db.transaction(async () => {
      reviews.delete(prev.id);
      if (prev.status === 'visible') listings.update(l.id, { rating_sum: l.rating_sum - prev.rating, rating_count: l.rating_count - 1 });
      await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'marketplace.review_removed', targetType: 'marketplace_listing', targetId: l.id, metadata: {} });
      return { rating: rating(listings.get(l.id)) };
    });
  }

  async function report({ businessId, actorUser, listingId, reason, detail: text }) {
    const l = visible(listingId, businessId);
    if (l.publisher_business_id === businessId) throw new AppError('CONFLICT', 'This is your own listing');
    if (reports.findOne((r) => r.listing_id === l.id && r.business_id === businessId && r.status === 'open')) throw new AppError('CONFLICT', 'You already have an open report for this listing');
    return db.transaction(async () => {
      reports.insert({ id: newId(), listing_id: l.id, business_id: businessId, reason, detail: text?.trim() || null, status: 'open', resolved_by: null, resolved_at: null, resolution_note: null, created_by: actorUser.id, created_at: now() });
      const open = reports.find((r) => r.listing_id === l.id && r.status === 'open'); const businesses = new Set(open.map((r) => r.business_id));
      const hide = l.visibility === 'public' && l.publisher_type === 'business' && businesses.size >= MARKET_LIMITS.reportsToHide;
      listings.update(l.id, { open_report_count: open.length, ...(hide ? { hidden_for_reports: true } : {}) });
      await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'marketplace.reported', targetType: 'marketplace_listing', targetId: l.id, metadata: { reason } });
      return { reported: true, hidden: hide };
    });
  }

  // ---- seeding of the platform's own listings
  /** Idempotent: creates a listing per official template, and a new version when the template's definition changed since the last start. */
  async function seed() {
    const stamp = now();
    await db.transaction(async () => {
      for (const o of officialListings()) {
        const hash = hashOf('workflow', o.definition); const existing = listings.findOne((l) => l.slug === o.slug);
        if (!existing) {
          const row = listings.insert({
            id: newId(), slug: o.slug, kind: 'workflow', publisher_type: 'platform', publisher_business_id: null, publisher_name: OFFICIAL_NAME, title: o.title, summary: o.summary, description: o.description, category: o.category, tags: o.tags, languages: o.languages, purpose: o.purpose,
            visibility: 'public', share_code: null, status: 'published', latest_version: 1, install_count: 0, rating_sum: 0, rating_count: 0, featured: ['order-confirmation', 'payment-reminder', 'delivery-confirmation'].includes(o.slug), open_report_count: 0, hidden_for_reports: false,
            decision_note: null, decided_by: null, decided_at: null, created_by: null, created_at: stamp, updated_at: stamp, published_at: stamp, delisted_at: null,
          });
          versions.insert({ id: newId(), listing_id: row.id, version: 1, status: 'published', definition: o.definition, parameters: o.parameters, requirements: marketKit.openRequirements(o.definition), scan: { clean: true }, hash, changelog: o.changelog, box_count: o.definition.nodes.length, created_by: null, created_at: stamp, decided_by: null, decided_at: null, decision_note: null, published_at: stamp });
        } else {
          const last = versions.find((v) => v.listing_id === existing.id).sort((a, b) => b.version - a.version)[0];
          if (last && last.hash !== hash) {
            const number = last.version + 1;
            versions.insert({ id: newId(), listing_id: existing.id, version: number, status: 'published', definition: o.definition, parameters: o.parameters, requirements: marketKit.openRequirements(o.definition), scan: { clean: true }, hash, changelog: 'Updated by the platform', box_count: o.definition.nodes.length, created_by: null, created_at: stamp, decided_by: null, decided_at: null, decision_note: null, published_at: stamp });
            listings.update(existing.id, { latest_version: number, languages: o.languages, summary: o.summary, description: o.description, updated_at: stamp });
          }
        }
      }
    });
  }

  return { seed, browse, detail, listReviews, install, update, installs: installsList, check, createListing, addVersion, delist: (a) => setDelisted({ ...a, delist: true }), relist: (a) => setDelisted({ ...a, delist: false }), mine, review, removeReview, report, admin };
}
