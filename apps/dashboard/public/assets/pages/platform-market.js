import { h, badge, banner, emptyState, button, busy, field, selectField, openModal, toast, tabs, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { timeAgo } from '../lib/format.js';
import { kvList } from '../lib/integration-ui.js';
import { table, td, tile } from '../lib/insights-ui.js';
import { CATEGORY_LABEL, REPORT_REASON_LABEL, kindBadge, langLabel, publisherBadge, ratingText, requirementsList, statusBadge, wordingBlocks } from '../lib/market-ui.js';

const SUB = [['queue', 'Waiting for review'], ['listings', 'All listings'], ['reports', 'Reports']];
let sub = 'queue';

/** The platform team's review of marketplace listings: approve or reject a version, delist, feature, and handle reports. */
export async function marketplaceAdminTab(ctx, body) {
  const fail = (title) => (e) => toast({ title, body: e.details?.map((d) => d.message).join(' ') || e.message, kind: 'bad' });
  const inner = h('div', { class: 'stack' });
  const go = (id) => { sub = id; mount(body, h('div', { class: 'stack' }, tabs(SUB.map(([i, l]) => ({ id: i, label: l })), sub, go), inner)); draw(); };
  mount(body, h('div', { class: 'stack' }, tabs(SUB.map(([i, l]) => ({ id: i, label: l })), sub, go), inner));
  const views = { queue, listings, reports };
  async function draw() { try { await views[sub](); } catch (e) { mount(inner, banner('bad', e.message)); } }
  await draw();

  async function queue() {
    const q = await api.get('/admin/marketplace/queue');
    const item = (w) => h('section', { class: 'card', 'data-testid': `review-${w.listing.slug}` }, h('div', { class: 'card-head' }, h('div', { class: 'row-wrap' }, h('h3', null, w.listing.title), badge(`Version ${w.version}`, 'accent'), kindBadge(w.listing.kind), w.listing.purpose === 'promotional' && badge('Promotional', 'warn'), h('span', { class: 'faint' }, `from ${w.listing.publisher.name}, ${timeAgo(w.submittedAt)}`)),
      h('div', { class: 'row-wrap' }, button({ label: 'Read the wording', size: 'sm', onClick: () => read(w) }), button({ label: 'Approve', size: 'sm', kind: 'primary', onClick: () => decide(w, 'approve') }), button({ label: 'Reject', size: 'sm', kind: 'danger', onClick: () => decide(w, 'reject') }))),
      h('div', { class: 'card-body stack-sm' }, h('p', { class: 'muted' }, w.listing.summary),
        !w.scanClean && banner('bad', 'The scan found private data in this version. It cannot be approved.'),
        kvList([['Boxes or prompts', String(w.boxCount)], ['What changed', w.changelog ?? '-'], ['Languages', w.listing.languages.map(langLabel).join(', ')], ['Removed settings', w.requirements.length ? `${w.requirements.length} listed for the installer` : 'None']]),
        w.differences && !w.differences.identical && h('p', { class: 'faint' }, `Compared with the approved version: ${w.differences.added.length} added, ${w.differences.removed.length} removed, ${w.differences.changed.length} changed${w.differences.changed.some((c) => c.wording) ? ' (wording changed)' : ''}.`)));
    mount(inner, h('div', { class: 'stack' }, h('div', { class: 'grid grid-3' }, tile('Waiting', q.waiting.length), tile('Hidden by reports', q.hidden.length), tile('Open reports', q.openReports)),
      q.hidden.length > 0 && banner('warn', h('strong', null, 'Hidden until looked at: '), q.hidden.map((l) => l.title).join(', ')),
      q.waiting.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'check', title: 'Nothing is waiting', text: 'New and updated public listings appear here.' })) : h('div', { class: 'stack' }, ...q.waiting.map(item))));
  }
  function read(w) {
    const langs = ['bn', ...new Set(w.wording.flatMap((x) => Object.keys(x.translations ?? {})))]; let lang = 'bn'; const box = h('div');
    const drawW = () => mount(box, h('div', { class: 'stack-sm' }, langs.length > 1 && h('div', { class: 'row-wrap' }, ...langs.map((c) => button({ label: langLabel(c), size: 'sm', kind: c === lang ? 'primary' : 'default', onClick: () => { lang = c; drawW(); } }))), wordingBlocks(w.wording, lang)));
    drawW();
    const dlg = openModal({ title: `${w.listing.title}, version ${w.version}`, description: 'Read every line a customer would hear or a team member would see. Look for wording that hides who is calling, pressures the customer, asks for secrets or does something other than the summary says.', wide: true,
      content: h('div', { class: 'stack' }, box, w.requirements.length > 0 && h('div', { class: 'stack-sm' }, h('h4', null, 'Removed from the shared copy'), requirementsList(w.requirements))), actions: [button({ label: 'Close', onClick: () => dlg.close() })] });
  }
  async function decide(w, decision) {
    const note = field({ label: decision === 'approve' ? 'Note to the publisher (optional)' : 'Why is it not approved?', name: 'note', value: '', required: decision === 'reject', maxlength: 500 }); const err = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: decision === 'approve' ? `Approve ${w.listing.title}?` : `Reject ${w.listing.title}?`, description: decision === 'approve' ? 'Every workspace can then install this version. Make sure you have read the wording.' : 'The publisher sees your reason and can share a changed version.', content: h('div', { class: 'stack' }, note.el, err),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: decision === 'approve' ? 'Approve' : 'Reject', kind: decision === 'approve' ? 'primary' : 'danger', onClick: (ev) => busy(ev.currentTarget, async () => { try { await api.post(`/admin/marketplace/listings/${w.listing.id}/versions/${w.versionId}/decision`, { decision, ...(note.input.value.trim() ? { note: note.input.value.trim() } : {}) }); dlg.close(); toast({ title: decision === 'approve' ? 'Approved' : 'Rejected' }); draw(); } catch (e) { err.textContent = e.details?.map((x) => x.message).join(' ') || e.message; } }) })] });
  }

  async function listings() {
    const filter = selectField({ label: 'Status', name: 'status', small: true, value: '', options: [{ value: '', label: 'All' }, ...['in_review', 'published', 'rejected', 'delisted'].map((s) => ({ value: s, label: s.replace('_', ' ') }))], onChange: (v) => load(v) });
    const holder = h('div');
    async function load(status) {
      const r = await api.get(`/admin/marketplace/listings${status ? `?status=${status}` : ''}`);
      mount(holder, table(['Listing', 'From', 'Status', { label: 'Installs', num: true }, 'Rating', ''], r.items.map((l) => h('tr', null,
        td(h('span', { class: 'stack-sm' }, h('strong', null, l.title), h('span', { class: 'faint' }, `${CATEGORY_LABEL[l.category] ?? l.category}, ${l.slug}`))), td(h('span', { class: 'row-wrap' }, l.publisher.name, publisherBadge(l.publisher))),
        td(h('span', { class: 'row-wrap' }, statusBadge(l.status), l.hiddenForReports && badge('Hidden by reports', 'warn'), l.featured && badge('Featured', 'ok'))), td(l.installCount, true), td(ratingText(l.rating)),
        td(h('span', { class: 'row-wrap' }, button({ label: 'Open', size: 'sm', onClick: () => open(l) }))))), { empty: 'No listings.' }));
    }
    mount(inner, h('div', { class: 'stack' }, h('div', { class: 'row-wrap' }, filter.el), holder)); await load('');
  }
  async function open(l) {
    const d = await api.get(`/admin/marketplace/listings/${l.id}`).catch((e) => { fail('Could not open the listing')(e); return null; }); if (!d) return;
    const acts = [button({ label: 'Close', onClick: () => dlg.close() })];
    if (l.status === 'published' && !l.hiddenForReports) acts.push(button({ label: l.featured ? 'Remove from featured' : 'Feature', onClick: async () => { try { await api.post(`/admin/marketplace/listings/${l.id}/feature`, { featured: !l.featured }); dlg.close(); toast({ title: 'Saved' }); draw(); } catch (e) { fail('Could not change it')(e); } } }));
    if (l.status === 'delisted' || l.hiddenForReports) acts.push(button({ label: 'Restore', kind: 'primary', onClick: async () => { try { await api.post(`/admin/marketplace/listings/${l.id}/restore`, {}); dlg.close(); toast({ title: 'Restored' }); draw(); } catch (e) { fail('Could not restore')(e); } } }));
    if (l.status !== 'delisted' && l.publisher.official === false) acts.push(button({ label: 'Delist', kind: 'danger', onClick: () => delist(l, dlg) }));
    const dlg = openModal({ title: l.title, description: `${l.publisher.name}. ${l.summary}`, wide: true, content: h('div', { class: 'stack' },
      h('h4', null, 'Versions'), table(['Version', 'Status', 'What changed'], d.versions.map((v) => h('tr', null, td(`v${v.version}`), td(statusBadge(v.status)), td(v.changelog ?? '-'))), { empty: 'No versions.' }),
      d.reports.length > 0 && h('div', { class: 'stack-sm' }, h('h4', null, 'Reports'), ...d.reports.map((r) => h('div', { class: 'mk-wording' }, h('div', { class: 'row-wrap' }, badge(REPORT_REASON_LABEL[r.reason] ?? r.reason, 'warn'), badge(r.status, 'plain'), h('span', { class: 'faint' }, timeAgo(r.createdAt))), r.detail && h('p', null, r.detail)))),
      d.reviews.length > 0 && h('div', { class: 'stack-sm' }, h('h4', null, 'Reviews'), ...d.reviews.map((r) => h('div', { class: 'mk-wording' }, h('div', { class: 'row-wrap' }, h('strong', null, `${r.rating} of 5`), r.status === 'hidden' && badge('Hidden', 'plain'), h('span', { class: 'faint' }, timeAgo(r.updatedAt)), r.status === 'visible' && button({ label: 'Hide', size: 'sm', onClick: () => hideReview(r, dlg) })), r.text && h('p', null, r.text))))), actions: acts });
  }
  function delist(l, parent) {
    const note = field({ label: 'Reason the publisher will read', name: 'note', maxlength: 500 }); const err = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: `Delist ${l.title}?`, description: 'The listing leaves the marketplace. Workspaces that installed it keep their copies.', content: h('div', { class: 'stack' }, note.el, err), actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Delist', kind: 'danger', onClick: (ev) => busy(ev.currentTarget, async () => { try { await api.post(`/admin/marketplace/listings/${l.id}/delist`, { note: note.input.value.trim() }); dlg.close(); parent.close(); toast({ title: 'Delisted' }); draw(); } catch (e) { err.textContent = e.details?.map((x) => x.message).join(' ') || e.message; } }) })] });
  }
  async function hideReview(r, parent) {
    const note = field({ label: 'Reason', name: 'reason', maxlength: 300 }); const err = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: 'Hide this review?', description: 'It leaves the list and the rating.', content: h('div', { class: 'stack' }, note.el, err), actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Hide', kind: 'danger', onClick: (ev) => busy(ev.currentTarget, async () => { try { await api.post(`/admin/marketplace/reviews/${r.id}/hide`, { reason: note.input.value.trim() }); dlg.close(); parent.close(); toast({ title: 'Review hidden' }); draw(); } catch (e) { err.textContent = e.details?.map((x) => x.message).join(' ') || e.message; } }) })] });
  }

  async function reports() {
    const r = await api.get('/admin/marketplace/reports');
    mount(inner, r.items.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'check', title: 'No open reports', text: 'Reports from workspaces appear here.' }))
      : table(['Listing', 'Reason', 'Details', 'Reported', ''], r.items.map((x) => h('tr', null, td(x.listing?.title ?? '-'), td(badge(REPORT_REASON_LABEL[x.reason] ?? x.reason, 'warn')), td(x.detail ?? '-'), td(timeAgo(x.createdAt)),
        td(h('span', { class: 'row-wrap' }, button({ label: 'Dismiss', size: 'sm', onClick: () => resolve(x, 'dismissed') }), button({ label: 'Act on it', size: 'sm', kind: 'danger', onClick: () => resolve(x, 'actioned') }))))), { empty: '' }));
  }
  async function resolve(x, resolution) {
    const act = resolution === 'actioned'; const note = field({ label: act ? 'Reason the publisher will read' : 'Note (optional)', name: 'note', required: act, value: '', maxlength: 500 }); const err = h('div', { class: 'error', role: 'alert' });
    const dlg = openModal({ title: act ? 'Act on this report' : 'Dismiss this report', description: act ? 'The listing is delisted and the publisher is told why.' : 'Nothing changes for the listing. If this was the last open report, a listing hidden by reports is shown again.', content: h('div', { class: 'stack' }, note.el, err),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: act ? 'Delist the listing' : 'Dismiss', kind: act ? 'danger' : 'primary', onClick: (ev) => busy(ev.currentTarget, async () => { try { await api.post(`/admin/marketplace/reports/${x.id}/resolve`, { resolution, ...(act ? { delist: true } : {}), ...(note.input.value.trim() ? { note: note.input.value.trim() } : {}) }); dlg.close(); toast({ title: 'Report resolved' }); draw(); } catch (e) { err.textContent = e.details?.map((y) => y.message).join(' ') || e.message; } }) })] });
  }
}
