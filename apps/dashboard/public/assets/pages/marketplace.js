import { h, badge, banner, skeleton, emptyState, errorState, button, busy, field, selectField, openModal, confirmDialog, toast, tabs, mount, copyText } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { navigate } from '../lib/router.js';
import { formatDateTime, timeAgo } from '../lib/format.js';
import { checkbox, envBadge, kvList } from '../lib/integration-ui.js';
import { wfBadge } from '../lib/workflow-ui.js';
import { CATEGORY_LABEL, KIND_LABEL, REPORT_REASON_LABEL, chips, kindBadge, langLabel, publisherBadge, ratingBar, ratingText, requirementsList, statusBadge, wordingBlocks } from '../lib/market-ui.js';

const PAGE = 12;
const SORTS = [['popular', 'Most installed'], ['rating', 'Best rated'], ['newest', 'Newest']];

/** The marketplace tab of Workflows: browse and install, see what you installed, and share your own (plan section 20 Phase 8). */
export async function marketplaceView({ ctx, base, tz, state }, root) {
  const canManage = ctx.can('workflows.manage'); const canPublish = ctx.can('marketplace.publish');
  const S = (state.market ??= { sub: 'browse', q: '', kind: '', category: '', language: '', publisher: '', sort: 'popular', offset: 0 });
  const body = h('div', { class: 'stack' });
  const fail = (title) => (e) => toast({ title, body: e.details?.map((d) => d.message).join(' ') || e.message, kind: 'bad' });
  const items = [{ id: 'browse', label: 'Browse' }, { id: 'installed', label: 'Installed' }, ...(canPublish ? [{ id: 'mine', label: 'My listings' }] : [])];
  const views = { browse, installed, mine };
  async function show() { mount(body, h('div', { class: 'card card-pad' }, skeleton(4))); try { await views[S.sub](); } catch (e) { mount(body, errorState(e, show)); } }
  const redraw = () => { mount(root, h('div', { class: 'stack' }, tabs(items, S.sub, (id) => { S.sub = id; redraw(); }), body)); show(); };
  mount(root, h('div', { class: 'stack' }, tabs(items, S.sub, (id) => { S.sub = id; redraw(); }), body));

  // ---------------------------------------------------------------- browse
  async function browse() {
    const q = new URLSearchParams({ limit: String(PAGE), offset: String(S.offset), sort: S.sort });
    for (const k of ['q', 'kind', 'category', 'language', 'publisher']) if (S[k]) q.set(k, S[k]);
    const r = await api.get(`${base}/marketplace?${q}`);
    const search = h('input', { class: 'input', type: 'search', name: 'q', value: S.q, placeholder: 'Search workflows and scripts', 'aria-label': 'Search' });
    const pick = (label, key, options) => selectField({ label, name: key, small: true, value: S[key], options, onChange: (v) => { S[key] = v; S.offset = 0; show(); } }).el;
    const filters = h('form', { class: 'mk-filters', onSubmit: (e) => { e.preventDefault(); S.q = search.value.trim(); S.offset = 0; show(); } },
      h('div', { class: 'field' }, h('label', null, 'Search'), search),
      pick('Kind', 'kind', [{ value: '', label: 'All kinds' }, ...r.facets.kinds.map((k) => ({ value: k.id, label: `${k.label} (${k.count})` }))]),
      pick('Category', 'category', [{ value: '', label: 'All categories' }, ...r.facets.categories.map((c) => ({ value: c.id, label: `${c.label} (${c.count})` }))]),
      pick('Language', 'language', [{ value: '', label: 'Any language' }, ...r.facets.languages.map((l) => ({ value: l.id, label: `${l.label} (${l.count})` }))]),
      pick('From', 'publisher', [{ value: '', label: 'Everyone' }, { value: 'official', label: 'Official' }, { value: 'community', label: 'Community' }]),
      pick('Sort', 'sort', SORTS.map(([value, label]) => ({ value, label }))));
    const keyBtn = button({ label: 'Open a shared listing', size: 'sm', onClick: openShared });
    const from = r.total === 0 ? 0 : S.offset + 1; const to = Math.min(S.offset + PAGE, r.total);
    const pager = h('div', { class: 'mk-pager' }, h('span', { class: 'faint' }, r.total ? `Showing ${from} to ${to} of ${r.total}` : ''),
      h('div', { class: 'row-wrap' }, button({ label: 'Previous', size: 'sm', disabled: S.offset === 0, onClick: () => { S.offset = Math.max(0, S.offset - PAGE); show(); } }), button({ label: 'Next', size: 'sm', disabled: to >= r.total, onClick: () => { S.offset += PAGE; show(); } })));
    mount(body, h('div', { class: 'stack' },
      banner('info', h('strong', null, 'Installing never publishes anything. '), 'A workflow arrives as a draft and a script pack as draft prompts. You test and publish them yourself.'),
      filters, h('div', { class: 'row-wrap' }, keyBtn),
      r.items.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'search', title: 'Nothing matches', text: 'Try a different search or clear a filter.' }))
        : h('div', { class: 'wf-grid' }, ...r.items.map(card)), r.total > PAGE && pager));
  }
  const card = (l) => h('section', { class: 'card wf-card mk-card', 'data-testid': `listing-${l.slug}` }, h('div', { class: 'card-body stack-sm' },
    h('div', { class: 'row-wrap' }, h('a', { class: 'wf-name', href: '#', onClick: (e) => { e.preventDefault(); openDetail(l.id); } }, l.title), publisherBadge(l.publisher), kindBadge(l.kind), l.purpose === 'promotional' && badge('Promotional', 'warn'), l.featured && badge('Featured', 'ok')),
    h('p', { class: 'muted' }, l.summary), chips(l.languages),
    h('div', { class: 'stack-sm' }, ratingBar(l.rating), h('div', { class: 'row-wrap faint' }, h('span', null, ratingText(l.rating)), h('span', null, `${l.installCount} workspace${l.installCount === 1 ? '' : 's'} installed it`), h('span', null, `Version ${l.latestVersion}`))),
    h('div', { class: 'row-wrap wf-actions' }, button({ label: 'View details', size: 'sm', onClick: () => openDetail(l.id) }), canManage && l.status === 'published' && button({ label: 'Install', size: 'sm', kind: 'primary', onClick: () => openDetail(l.id, null, true) }))));

  function openShared() {
    const key = field({ label: 'Share key', name: 'key', placeholder: 'Paste the key the publisher gave you', hint: 'A share key opens a listing that is not in the public list.' }); const err = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: 'Open a shared listing', content: h('div', { class: 'stack' }, key.el, err), actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Open', kind: 'primary', onClick: () => {
      const [id, code] = key.input.value.trim().split('.'); if (!id || !code) { err.textContent = 'A share key has two parts joined by a dot.'; return; }
      dlg.close(); openDetail(id, code);
    } })] });
  }

  // ---------------------------------------------------------------- detail
  async function openDetail(id, shareCode = null, installNow = false) {
    let d;
    try { d = await api.get(`${base}/marketplace/listings/${id}${shareCode ? `?shareCode=${encodeURIComponent(shareCode)}` : ''}`); } catch (e) { fail('Could not open the listing')(e); return; }
    const l = d.listing; const v = d.version;
    const reviews = (await api.get(`${base}/marketplace/listings/${id}/reviews?limit=5${shareCode ? `&shareCode=${encodeURIComponent(shareCode)}` : ''}`).catch(() => ({ items: [], total: 0 })));
    const langs = ['bn', ...new Set((v?.wording ?? []).flatMap((w) => Object.keys(w.translations ?? {})))];
    const wordingBox = h('div'); let lang = 'bn';
    const drawWording = () => mount(wordingBox, h('div', { class: 'stack-sm' }, langs.length > 1 && h('div', { class: 'row-wrap' }, ...langs.map((c) => button({ label: langLabel(c), size: 'sm', kind: c === lang ? 'primary' : 'default', onClick: () => { lang = c; drawWording(); } }))), wordingBlocks(v?.wording ?? [], lang)));
    drawWording();
    const reviewBox = h('div', { class: 'stack-sm' }, ...(reviews.items.length ? reviews.items.map((r) => h('div', { class: 'mk-wording' }, h('div', { class: 'row-wrap' }, h('strong', null, `${r.rating} of 5`), r.mine && badge('Your review', 'info'), h('span', { class: 'faint' }, timeAgo(r.updatedAt))), r.text && h('p', null, r.text))) : [h('p', { class: 'muted' }, 'No reviews yet.')]));
    const content = h('div', { class: 'stack' },
      h('div', { class: 'row-wrap' }, publisherBadge(l.publisher), kindBadge(l.kind), statusBadge(l.status), l.purpose === 'promotional' && badge('Promotional', 'warn'), badge(CATEGORY_LABEL[l.category] ?? l.category, 'plain'), h('span', { class: 'faint' }, `by ${l.publisher.name}`)),
      l.description && h('p', null, l.description),
      kvList([['Languages', l.languages.map(langLabel).join(', ')], ['Version', v ? `${v.version}${v.changelog ? `: ${v.changelog}` : ''}` : 'None yet'], ['Boxes or prompts', v ? String(v.boxCount) : '-'], ['Installed by', `${l.installCount} workspace${l.installCount === 1 ? '' : 's'}`], ['Rating', ratingText(l.rating)]]),
      l.purpose === 'promotional' && banner('warn', 'This is promotional follow-up. Customers need promotional consent, and quiet hours and contact limits still apply.'),
      v?.unofficialNotice && banner(l.visibility === 'unlisted' ? 'warn' : 'info', l.visibility === 'unlisted' ? 'This listing is not in the public list and has not been reviewed by the platform team. Read every line of wording before you publish anything you install.' : `Shared by ${l.publisher.name} and approved by the platform team. It is not an official template: read the wording before you publish an installed workflow.`),
      d.updateAvailable && banner('info', 'You have installed an older version. Installing again creates a new draft next to your copy.'),
      v && h('section', { class: 'stack-sm' }, h('h4', null, 'What you need to supply'), requirementsList(v.requirements)),
      v?.parameters?.length > 0 && h('section', { class: 'stack-sm' }, h('h4', null, 'Settings you can change when installing'), h('ul', { class: 'plain-list' }, ...v.parameters.map((p) => h('li', null, `${p.label}: starts at ${p.default}${p.type === 'integer' ? ` (from ${p.min} to ${p.max})` : ''}`)))),
      v && h('section', { class: 'stack-sm' }, h('h4', null, 'Wording'), wordingBox),
      h('section', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, h('h4', null, 'Reviews'), h('span', { class: 'faint' }, ratingText(l.rating))), reviewBox),
      d.installs.length > 0 && h('p', { class: 'faint' }, `You installed this ${d.installs.length} time${d.installs.length === 1 ? '' : 's'}; the last one ${timeAgo(d.installs[0].installedAt)}.`));
    const canInstall = canManage && v && (l.status === 'published' || l.mine);
    const actions = [button({ label: 'Close', onClick: () => dlg.close() }),
      canManage && !l.mine && button({ label: 'Report', onClick: () => openReport(l) }), d.canReview && button({ label: d.myReview ? 'Change my review' : 'Review', onClick: () => openReview(l, d.myReview, () => { dlg.close(); openDetail(id, shareCode); }) }),
      canInstall && button({ label: 'Install', kind: 'primary', onClick: () => openInstall(d, shareCode, dlg) })].filter(Boolean);
    const dlg = openModal({ title: l.title, description: l.summary, content, actions, wide: true });
    if (installNow && canInstall) openInstall(d, shareCode, dlg);
  }

  function openInstall(d, shareCode, parent) {
    const l = d.listing; const v = d.version; const isWorkflow = l.kind === 'workflow';
    const name = field({ label: 'Name', name: 'name', value: l.title, hint: 'A name that is not used yet in the same environment gets this exact name; otherwise a number is added.' });
    const env = selectField({ label: 'Environment', name: 'environment', value: 'test', options: [{ value: 'test', label: 'Test (sandbox, safe to try)' }, { value: 'live', label: 'Live (real customers)' }], hint: 'Build and test in the test environment first.' });
    const inputs = (v.parameters ?? []).map((p) => ({ p, el: field({ label: p.label, name: p.id, type: p.type === 'integer' ? 'number' : 'text', value: String(p.default ?? ''), hint: p.type === 'integer' ? `From ${p.min} to ${p.max}` : undefined, required: false }) }));
    const err = h('div', { class: 'error', role: 'alert' });
    const go = (ev) => busy(ev.currentTarget, async () => {
      err.textContent = '';
      const parameters = {}; for (const { p, el } of inputs) { const raw = el.input.value.trim(); if (raw === '' || String(p.default) === raw) continue; parameters[p.id] = p.type === 'integer' ? Number(raw) : raw; }
      try {
        const r = await api.post(`${base}/marketplace/listings/${l.id}/install`, { ...(isWorkflow ? { environment: env.select.value, name: name.input.value.trim() } : {}), ...(shareCode ? { shareCode } : {}), parameters });
        dlg.close(); parent?.close(); showInstalled(l, r);
      } catch (e) { err.textContent = e.details?.map((x) => x.message).join(' ') || e.message; }
    });
    const dlg = openModal({ title: `Install ${l.title}`, description: isWorkflow ? 'A draft workflow is created in your workspace. Nothing is published or switched on.' : `The prompts are added to Voice Studio as drafts in ${langLabel(v.wording.length ? (l.languages[0] ?? 'bn') : 'bn')}. What is live now is not changed.`,
      content: h('div', { class: 'stack' }, isWorkflow && h('div', { class: 'grid grid-2' }, name.el, env.el), ...inputs.map((i) => i.el.el), v.requirements.length > 0 && h('div', { class: 'stack-sm' }, h('h4', null, 'You will need to supply'), requirementsList(v.requirements)), err),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Install as a draft', kind: 'primary', onClick: go })] });
  }

  function showInstalled(l, r) {
    const issues = r.validation?.issues ?? [];
    const dlg = openModal({ title: 'Installed as a draft', description: r.next, wide: true, content: h('div', { class: 'stack' },
      r.validation && (r.validation.ok ? banner('ok', 'The draft passes the checks. Run the simulation, then publish it when you are happy with it.') : banner('warn', h('strong', null, 'The draft needs your attention before it can be published.'))),
      issues.length > 0 && h('ul', { class: 'plain-list' }, ...issues.map((i) => h('li', { class: `mk-sev-${i.level}` }, i.message))),
      r.requirements.length > 0 && h('div', { class: 'stack-sm' }, h('h4', null, 'Still to supply'), requirementsList(r.requirements)),
      r.scriptsCreated > 0 && h('p', null, `${r.scriptsCreated} prompts were added as drafts.`)),
    actions: [button({ label: 'Close', onClick: () => { dlg.close(); if (S.sub === 'installed') show(); } }), r.workflow ? button({ label: 'Open the workflow', kind: 'primary', onClick: () => { dlg.close(); navigate(`/workflows/edit/${r.workflow.id}`); } }) : button({ label: 'Open Voice Studio', kind: 'primary', onClick: () => { dlg.close(); navigate('/voice-studio'); } })] });
  }

  function openReview(l, mine, done) {
    const rating = selectField({ label: 'Rating', name: 'rating', value: String(mine?.rating ?? 5), options: [5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: `${n} of 5` })) });
    const text = h('textarea', { class: 'textarea', rows: 4, maxlength: 500, 'aria-label': 'Your review' }, mine?.text ?? ''); const err = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: `Review ${l.title}`, description: 'Say what worked and what did not. Do not include phone numbers, email addresses or web addresses.', content: h('div', { class: 'stack' }, rating.el, h('div', { class: 'field' }, h('label', null, 'Your words (optional)'), text), err),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), mine && button({ label: 'Remove my review', kind: 'danger', onClick: (ev) => busy(ev.currentTarget, async () => { await api.del(`${base}/marketplace/listings/${l.id}/review`); dlg.close(); toast({ title: 'Review removed' }); done(); }).catch(fail('Could not remove the review')) }),
        button({ label: 'Save review', kind: 'primary', onClick: (ev) => busy(ev.currentTarget, async () => { try { await api.put(`${base}/marketplace/listings/${l.id}/review`, { rating: Number(rating.select.value), ...(text.value.trim() ? { text: text.value.trim() } : {}) }); dlg.close(); toast({ title: 'Thank you for the review' }); done(); } catch (e) { err.textContent = e.details?.map((x) => x.message).join(' ') || e.message; } }) })].filter(Boolean) });
  }

  function openReport(l) {
    const reason = selectField({ label: 'What is wrong?', name: 'reason', value: 'misleading', options: Object.entries(REPORT_REASON_LABEL).map(([value, label]) => ({ value, label })) });
    const detail = h('textarea', { class: 'textarea', rows: 3, maxlength: 500, 'aria-label': 'Details' }); const err = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: `Report ${l.title}`, description: 'The platform team reads every report. Three reports from different workspaces hide a public listing until a reviewer has looked at it.', content: h('div', { class: 'stack' }, reason.el, h('div', { class: 'field' }, h('label', null, 'Details (optional)'), detail), err),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Send report', kind: 'primary', onClick: (ev) => busy(ev.currentTarget, async () => { try { await api.post(`${base}/marketplace/listings/${l.id}/report`, { reason: reason.select.value, ...(detail.value.trim() ? { detail: detail.value.trim() } : {}) }); dlg.close(); toast({ title: 'Report sent' }); } catch (e) { err.textContent = e.message; } }) })] });
  }

  // ---------------------------------------------------------------- installed
  async function installed() {
    const r = await api.get(`${base}/marketplace/installs`);
    if (r.items.length === 0) { mount(body, h('div', { class: 'card' }, emptyState({ iconName: 'inbox', title: 'Nothing installed yet', text: 'Install a workflow or a voice script pack from Browse. It arrives as a draft you can test.' }))); return; }
    const row = (i) => h('tr', null,
      h('td', null, h('a', { href: '#', onClick: (e) => { e.preventDefault(); openDetail(i.listingId); } }, i.title), ' ', h('span', { class: 'faint' }, KIND_LABEL[i.kind] ?? i.kind)),
      h('td', { class: 'num' }, `v${i.version}`, i.source === 'update' && ' ', i.source === 'update' && badge('Update', 'info')), h('td', null, i.environment === 'workspace' ? badge('Voice Studio', 'plain') : envBadge(i.environment)),
      h('td', null, i.workflow ? h('span', { class: 'row-wrap' }, h('a', { href: `#/workflows/edit/${i.workflow.id}` }, i.workflow.name), wfBadge(i.workflow.status)) : `${i.scriptsCreated} prompts`), h('td', { class: 'muted' }, formatDateTime(i.installedAt, tz)),
      h('td', { class: 'cell-actions' }, i.updateAvailable ? h('span', { class: 'row-wrap' }, badge(`Version ${i.latestVersion} available`, 'accent'), canManage && button({ label: 'Install update', size: 'sm', kind: 'primary', onClick: () => update(i) })) : h('span', { class: 'faint' }, 'Up to date')));
    mount(body, h('div', { class: 'card table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Listing', 'Version', 'Where', 'Copy', 'Installed', ''].map((t) => h('th', null, t)))), h('tbody', null, ...r.items.map(row)))),
      h('p', { class: 'faint' }, 'An update is installed as a new draft next to your copy. Your copy is never changed.'));
  }
  async function update(i) {
    if (!(await confirmDialog({ title: 'Install the update?', message: 'A new draft is created next to your copy. Nothing you built or published is changed.', confirmLabel: 'Install update' }))) return;
    try { const r = await api.post(`${base}/marketplace/installs/${i.id}/update`, {}); const diff = r.differences; showInstalled({ title: i.title }, { ...r, next: diff ? `What changed: ${diff.added.length} added, ${diff.removed.length} removed, ${diff.changed.length} changed${diff.changed.some((c) => c.wording) ? ', including wording' : ''}. ${r.note}` : r.note }); show(); } catch (e) { fail('Could not install the update')(e); }
  }

  // ---------------------------------------------------------------- my listings
  async function mine() {
    const r = await api.get(`${base}/marketplace/mine`);
    const head = h('div', { class: 'row-wrap' }, button({ label: 'Share a workflow or prompts', kind: 'primary', onClick: () => shareDialog() }), h('div', { class: 'spacer' }), h('span', { class: 'faint' }, `${r.items.length} of ${r.limit} listings`));
    const card = (l) => h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('div', { class: 'row-wrap' }, h('h3', null, l.title), statusBadge(l.status), kindBadge(l.kind), badge(l.visibility === 'unlisted' ? 'Unlisted' : 'Public', 'plain')),
      h('div', { class: 'row-wrap' }, l.status !== 'delisted' && button({ label: 'Share a new version', size: 'sm', onClick: () => shareDialog(l) }), l.status === 'delisted' ? button({ label: 'List again', size: 'sm', onClick: () => toggle(l, 'relist') }) : button({ label: 'Delist', size: 'sm', onClick: () => toggle(l, 'delist') }))),
      h('div', { class: 'card-body stack-sm' }, h('p', { class: 'muted' }, l.summary),
        l.status === 'rejected' && l.decisionNote && banner('bad', h('strong', null, 'Not approved: '), l.decisionNote), l.status === 'delisted' && l.decisionNote && banner('warn', h('strong', null, 'Delisted by the platform team: '), l.decisionNote),
        l.openReports > 0 && banner('warn', `${l.openReports} open report${l.openReports === 1 ? '' : 's'} from other workspaces.`),
        kvList([['Installed by', `${l.installCount} workspace${l.installCount === 1 ? '' : 's'}`], ['Rating', ratingText(l.rating)], ['Latest approved version', l.latestVersion ? String(l.latestVersion) : 'None yet']]),
        l.shareCode && h('div', { class: 'stack-sm' }, h('div', { class: 'faint' }, 'Share key (give it to the people who should find this listing)'), h('div', { class: 'row-wrap' }, h('span', { class: 'mk-key' }, `${l.id}.${l.shareCode}`), button({ label: 'Copy', size: 'sm', onClick: () => copyText(`${l.id}.${l.shareCode}`, 'Share key copied') }))),
        h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Version', 'Status', 'What changed', 'Shared'].map((t) => h('th', null, t)))), h('tbody', null, ...l.versions.map((x) => h('tr', null, h('td', { class: 'num' }, `v${x.version}`), h('td', null, statusBadge(x.status)), h('td', null, x.changelog ?? '-', x.decisionNote && h('div', { class: 'faint' }, x.decisionNote)), h('td', { class: 'muted' }, timeAgo(x.createdAt)))))))));
    mount(body, h('div', { class: 'stack' }, head, banner('info', 'A shared workflow carries no phone numbers, caller IDs, message templates, segments or brand names of yours. They are removed and listed as requirements for the installer. Public listings wait for the platform team.'),
      r.items.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'flow', title: 'You have not shared anything', text: 'Publish a workflow first, then share it here. Only a published version can be shared.' })) : h('div', { class: 'stack' }, ...r.items.map(card))));
  }
  async function toggle(l, action) {
    if (action === 'delist' && !(await confirmDialog({ title: 'Delist this listing?', message: 'It leaves the marketplace and nobody can install it. Workspaces that already installed it keep their copies.', confirmLabel: 'Delist', danger: true }))) return;
    try { await api.post(`${base}/marketplace/listings/${l.id}/${action}`, {}); toast({ title: action === 'delist' ? 'Listing delisted' : 'Listing is back' }); show(); } catch (e) { fail('Could not change the listing')(e); }
  }

  async function shareDialog(listing = null) {
    const [wfs, langs] = await Promise.all([api.get(`${base}/workflows`).then((r) => r.items.filter((w) => w.publishedVersion)).catch(() => []), api.get(`${base}/languages`).then((r) => r.items.filter((x) => x.enabled)).catch(() => [])]);
    const kindSel = selectField({ label: 'What to share', name: 'kind', value: listing?.kind ?? 'workflow', options: [{ value: 'workflow', label: 'A published workflow' }, { value: 'script_pack', label: 'Voice Studio prompts of one language' }] });
    if (listing) kindSel.select.disabled = true;
    const wfSel = selectField({ label: 'Workflow', name: 'workflowId', value: wfs[0]?.id ?? '', options: wfs.length ? wfs.map((w) => ({ value: w.id, label: `${w.name} (${w.environment}, version ${w.publishedVersion})` })) : [{ value: '', label: 'No published workflow yet' }], hint: 'The newest published version is shared, not the draft.' });
    const langSel = selectField({ label: 'Language', name: 'language', value: langs[0]?.code ?? 'bn', options: langs.map((x) => ({ value: x.code, label: x.label })) });
    const title = field({ label: 'Title', name: 'title', value: listing?.title ?? '', readonly: Boolean(listing), maxlength: 80 }); const summary = field({ label: 'Summary', name: 'summary', value: listing?.summary ?? '', readonly: Boolean(listing), maxlength: 200, hint: 'One or two sentences shown on the card.' });
    const description = h('textarea', { class: 'textarea', rows: 3, maxlength: 2000, readonly: listing ? true : undefined, 'aria-label': 'Description' }, listing?.description ?? '');
    const category = selectField({ label: 'Category', name: 'category', value: listing?.category ?? 'other', options: Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label })) });
    const tags = field({ label: 'Tags', name: 'tags', value: listing?.tags?.join(', ') ?? '', readonly: Boolean(listing), hint: 'Two to six words separated by commas, for search.' });
    const visibility = selectField({ label: 'Who can find it', name: 'visibility', value: listing?.visibility ?? 'public', options: [{ value: 'public', label: 'Everyone, after the platform team approves it' }, { value: 'unlisted', label: 'Only people with the share key (not reviewed)' }] });
    if (listing) visibility.select.disabled = true;
    const changelog = field({ label: listing ? 'What changed' : 'First release note', name: 'changelog', value: '', required: false, maxlength: 300 });
    const checkBox = h('div', { class: 'stack-sm', 'aria-live': 'polite' }); const paramBox = h('div', { class: 'stack-sm' }); const err = h('div', { class: 'error', role: 'alert' });
    let ready = false; let params = [];
    const source = () => (kindSel.select.value === 'workflow' ? { kind: 'workflow', workflowId: wfSel.select.value } : { kind: 'script_pack', language: langSel.select.value });
    const showIf = (el, on) => (on ? el.classList.remove('hidden') : el.classList.add('hidden'));
    const sync = () => { showIf(wfSel.el, kindSel.select.value === 'workflow'); showIf(langSel.el, kindSel.select.value === 'script_pack'); showIf(paramBox, kindSel.select.value === 'workflow'); ready = false; mount(checkBox); loadParams(); };
    kindSel.select.addEventListener('change', sync); wfSel.select.addEventListener('change', sync); langSel.select.addEventListener('change', sync);
    async function loadParams() {
      mount(paramBox); params = [];
      if (kindSel.select.value !== 'workflow' || !wfSel.select.value) return;
      const wf = await api.get(`${base}/workflows/${wfSel.select.value}`).catch(() => null); if (!wf) return;
      const found = []; for (const n of wf.definition.nodes) for (const [k, val] of Object.entries(n.config ?? {})) if (Number.isInteger(val) && n.type !== 'trigger') found.push({ node: n, key: k, value: val });
      if (!found.length) return;
      const rows = found.map((f) => { const on = checkbox({ label: '', name: `${f.node.id}.${f.key}` }); const label = h('input', { class: 'input', value: `${f.node.label || f.node.type}: ${f.key}`, maxlength: 60, 'aria-label': 'Label' }); const min = h('input', { class: 'input', type: 'number', value: String(Math.max(0, Math.floor(f.value / 4))), 'aria-label': 'Smallest' }); const max = h('input', { class: 'input', type: 'number', value: String(f.value * 4 + 10), 'aria-label': 'Largest' }); return { f, on, label, min, max, el: h('div', { class: 'mk-param' }, on.input, label, min, max) }; });
      params = rows; mount(paramBox, h('h4', null, 'Settings the installer may change (optional)'), h('div', { class: 'mk-param faint' }, h('span'), h('span', null, 'Label'), h('span', null, 'Smallest'), h('span', null, 'Largest')), ...rows.map((r) => r.el));
    }
    const declared = () => params.filter((r) => r.on.input.checked).map((r, i) => ({ id: `setting_${i + 1}`, label: r.label.value.trim(), type: 'integer', nodeId: r.f.node.id, path: r.f.key, min: Number(r.min.value), max: Number(r.max.value) }));
    async function check(ev) {
      err.textContent = ''; await busy(ev.currentTarget, async () => {
        try {
          const r = await api.post(`${base}/marketplace/check`, { ...source(), ...(declared().length ? { parameters: declared() } : {}) }); ready = r.ok;
          mount(checkBox, r.ok ? banner('ok', `Ready to share: ${r.sourceName}, ${r.boxCount} ${source().kind === 'workflow' ? 'boxes' : 'prompts'}, languages ${r.languages.map(langLabel).join(', ')}.`) : banner('bad', h('strong', null, 'It cannot be shared yet. '), h('ul', { class: 'plain-list' }, ...r.problems.map((p) => h('li', null, p)), ...r.findings.map((f) => h('li', null, `${f.nodeId ? `Box ${f.nodeId}` : 'Text'}, ${f.field}: contains ${f.label}`)))),
            r.requirements.length > 0 && h('div', { class: 'stack-sm' }, h('h4', null, 'Removed from the shared copy'), requirementsList(r.requirements)));
        } catch (e) { mount(checkBox, banner('bad', e.message)); }
      });
    }
    async function submit(ev) {
      err.textContent = '';
      if (!ready) { err.textContent = 'Check what will be shared first, and fix anything it reports.'; return; }
      await busy(ev.currentTarget, async () => {
        try {
          const res = listing ? await api.post(`${base}/marketplace/listings/${listing.id}/versions`, { ...(source().kind === 'workflow' ? { workflowId: source().workflowId } : { language: source().language }), ...(changelog.input.value.trim() ? { changelog: changelog.input.value.trim() } : {}) })
            : await api.post(`${base}/marketplace/listings`, { ...source(), title: title.input.value.trim(), summary: summary.input.value.trim(), ...(description.value.trim() ? { description: description.value.trim() } : {}), category: category.select.value, tags: tags.input.value.split(',').map((x) => x.trim()).filter(Boolean), visibility: visibility.select.value, ...(declared().length ? { parameters: declared() } : {}), ...(changelog.input.value.trim() ? { changelog: changelog.input.value.trim() } : {}) });
          dlg.close(); toast({ title: listing ? 'New version shared' : 'Listing created', body: res.message }); show();
        } catch (e) { err.textContent = e.details?.map((x) => x.message).join(' ') || e.message; }
      });
    }
    const dlg = openModal({ title: listing ? `New version of ${listing.title}` : 'Share a workflow or prompts', description: 'Private data is checked for and workspace settings are removed from what is shared.', wide: true,
      content: h('div', { class: 'stack' }, kindSel.el, wfSel.el, langSel.el, ...(listing ? [] : [title.el, summary.el, h('div', { class: 'field' }, h('label', null, 'Description (optional)'), description), h('div', { class: 'grid grid-2' }, category.el, tags.el), visibility.el]), changelog.el, paramBox, h('div', { class: 'row-wrap' }, button({ label: 'Check what will be shared', onClick: check })), checkBox, err),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: listing ? 'Share new version' : 'Share', kind: 'primary', onClick: submit })] });
    sync();
  }

  await show(); // last, so that everything above is initialised before the first view draws
}
