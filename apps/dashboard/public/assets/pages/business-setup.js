import { h, banner, button, busy, field, selectField, openModal, confirmDialog, toast, emptyState, mount } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { BUSINESS_TYPES, VERIFICATION_DOCUMENT_KINDS, UPLOAD_LIMITS } from '/shared/contracts/index.mjs';
import { dataTable, dateOnly, downloadBase64, fileToBase64, kv, section, statusBadge } from '../lib/saas-ui.js';

const VERIFICATION_TEXT = {
  not_required: 'Verification is not required on a private deployment.',
  not_submitted: 'The business is not verified yet. Verification is needed before live API keys, a live voice provider account or live calls.',
  submitted: 'Your request was received. A platform reviewer will look at it, usually within one business day.',
  in_review: 'A reviewer is looking at your documents now.',
  needs_info: 'The reviewer needs more information. Read the note and submit again.',
  approved: 'The business is verified. Live API keys, a live voice provider account and caller ID requests are open to you.',
  rejected: 'The request was not approved. Read the note, fix what is missing and submit again.',
  revoked: 'The verification was withdrawn. Read the note and submit again.',
};

export async function businessTab(ctx, body) {
  const base = `/businesses/${ctx.active().businessId}`;
  const editable = ctx.can('business.update');
  const [{ profile, locked }, ver, ids] = await Promise.all([api.get(`${base}/business-profile`), api.get(`${base}/verification`), ctx.can('integrations.read') ? api.get(`${base}/caller-ids`) : Promise.resolve({ items: [], required: false })]);
  const reload = () => businessTab(ctx, body);

  // ---- profile ----
  const p = profile ?? {};
  const f = {
    legalName: field({ label: 'Legal business name', name: 'legalName', value: p.legalName ?? '', readonly: !editable }),
    tradeName: field({ label: 'Trading name', name: 'tradeName', value: p.tradeName ?? '', required: false, readonly: !editable }),
    registrationNumber: field({ label: 'Trade licence or registration number', name: 'registrationNumber', value: p.registrationNumber ?? '', required: false, readonly: !editable }),
    taxId: field({ label: 'Tax or VAT registration number', name: 'taxId', value: p.taxId ?? '', required: false, readonly: !editable }),
    websiteUrl: field({ label: 'Website', name: 'websiteUrl', value: p.websiteUrl ?? '', required: false, placeholder: 'https://', readonly: !editable }),
    industry: field({ label: 'Industry', name: 'industry', value: p.industry ?? '', required: false, readonly: !editable }),
    addressLine: field({ label: 'Address', name: 'addressLine', value: p.addressLine ?? '', required: false, readonly: !editable }),
    city: field({ label: 'City', name: 'city', value: p.city ?? '', required: false, readonly: !editable }),
    contactName: field({ label: 'Contact person', name: 'contactName', value: p.contactName ?? '', readonly: !editable }),
    contactEmail: field({ label: 'Contact email', name: 'contactEmail', type: 'email', value: p.contactEmail ?? '', readonly: !editable }),
    contactPhone: field({ label: 'Contact phone', name: 'contactPhone', value: p.contactPhone ?? '', placeholder: '01XXXXXXXXX', readonly: !editable }),
    expectedMonthlyCalls: field({ label: 'Expected calls a month', name: 'expectedMonthlyCalls', type: 'number', value: p.expectedMonthlyCalls ?? '', required: false, readonly: !editable }),
  };
  const type = selectField({ label: 'Business type', name: 'businessType', options: Object.entries(BUSINESS_TYPES).map(([value, label]) => ({ value, label })), value: p.businessType ?? 'private_limited' });
  type.select.disabled = !editable;
  const useCase = h('textarea', { class: 'input', rows: 3, name: 'useCase', 'aria-label': 'What will you use the platform for', placeholder: 'For example: confirm cash on delivery orders before dispatch.', disabled: !editable }, p.useCase ?? '');
  const save = button({ label: 'Save profile', kind: 'primary', onClick: () => form.requestSubmit(), disabled: !editable });
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault();
    Object.values(f).forEach((x) => x.setError(''));
    await busy(save, async () => {
      const input = { businessType: type.select.value };
      for (const [k, x] of Object.entries(f)) if (x.input.value !== '') input[k] = k === 'expectedMonthlyCalls' ? Number(x.input.value) : x.input.value;
      if (useCase.value.trim()) input.useCase = useCase.value.trim();
      try { await api.put(`${base}/business-profile`, input); toast({ title: 'Business profile saved' }); await reload(); }
      catch (err) { const fe = err instanceof ApiError ? err.fieldErrors() : {}; let shown = false; for (const [k, m] of Object.entries(fe)) if (f[k]) { f[k].setError(m); shown = true; } if (!shown) toast({ title: 'Could not save the profile', body: err.message, kind: 'bad' }); }
    });
  } }, locked ? banner('info', 'The legal name, business type, registration number and tax ID are verified and locked. Open a support request to change them.') : null,
  h('div', { class: 'grid grid-2' }, f.legalName.el, f.tradeName.el, type.el, f.registrationNumber.el, f.taxId.el, f.websiteUrl.el, f.industry.el, f.city.el), f.addressLine.el,
  h('div', { class: 'grid grid-2' }, f.contactName.el, f.contactEmail.el, f.contactPhone.el, f.expectedMonthlyCalls.el), h('label', { class: 'field' }, h('span', { class: 'label' }, 'What will you use the platform for?'), useCase), editable ? h('div', null, save) : null);

  // ---- verification ----
  const canSubmit = editable && ['not_submitted', 'needs_info', 'rejected', 'revoked'].includes(ver.status) && ver.required;
  const cur = ver.current;
  function submitDialog() {
    const rows = [];
    const list = h('div', { class: 'stack' });
    const addRow = () => {
      const kind = selectField({ label: 'Document type', name: `kind${rows.length}`, options: Object.entries(VERIFICATION_DOCUMENT_KINDS).map(([value, label]) => ({ value, label })), value: 'trade_license' });
      const file = h('input', { class: 'input', type: 'file', accept: 'application/pdf,image/png,image/jpeg', 'aria-label': 'Document file' });
      rows.push({ kind, file }); list.append(h('div', { class: 'grid grid-2 doc-row' }, kind.el, h('label', { class: 'field' }, h('span', { class: 'label' }, 'File'), file)));
    };
    addRow();
    const err = h('div', { 'aria-live': 'assertive' });
    const submit = button({ label: 'Submit for verification', kind: 'primary', onClick: async () => {
      mount(err, '');
      await busy(submit, async () => {
        try {
          const documents = [];
          for (const r of rows) { const file = r.file.files[0]; if (!file) continue; if (file.size > UPLOAD_LIMITS.documentBytes) throw new Error(`${file.name} is larger than ${Math.floor(UPLOAD_LIMITS.documentBytes / 1000)} KB`); documents.push({ kind: r.kind.select.value, filename: file.name, contentType: file.type, dataBase64: await fileToBase64(file) }); }
          if (!documents.length) throw new Error('Choose at least one document');
          await api.post(`${base}/verification`, { documents }); dialog.close(); toast({ title: 'Verification requested', body: 'You will get an email and a notification with the decision.' }); await reload();
        } catch (e) { mount(err, banner('bad', e.message)); }
      });
    } });
    const dialog = openModal({ wide: true, title: 'Submit documents for verification', description: `Upload a PDF, PNG or JPEG of up to ${Math.floor(UPLOAD_LIMITS.documentBytes / 1000)} KB each, at most ${UPLOAD_LIMITS.documentsPerRequest} files. Do not upload personal identity documents.`,
      content: h('div', { class: 'stack' }, list, err, rows.length < UPLOAD_LIMITS.documentsPerRequest ? button({ label: 'Add another document', size: 'sm', onClick: () => { if (rows.length < UPLOAD_LIMITS.documentsPerRequest) addRow(); } }) : null), actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }
  const docLinks = cur?.documents?.length ? h('div', { class: 'row-wrap' }, ...cur.documents.map((d) => button({ label: `${d.filename}`, size: 'sm', onClick: async () => { try { downloadBase64(await api.get(`${base}/verification/${cur.id}/documents/${d.id}`)); } catch (e) { toast({ title: 'Could not open the file', body: e.message, kind: 'bad' }); } } }))) : null;
  const verification = section('Business verification', 'The platform checks that a real, licensed business is behind the workspace before live calling is turned on.',
    h('div', { class: 'row-wrap' }, statusBadge(ver.status), h('span', { class: 'muted' }, VERIFICATION_TEXT[ver.status])),
    cur?.decisionNote ? banner(ver.status === 'approved' ? 'info' : 'warn', `Reviewer note: ${cur.decisionNote}`) : null,
    cur ? kv([['Submitted', dateOnly(cur.submittedAt)], cur.reviewedAt && ['Reviewed', dateOnly(cur.reviewedAt)]]) : null, docLinks,
    canSubmit ? h('div', null, button({ label: ver.status === 'not_submitted' ? 'Submit documents' : 'Submit again', kind: 'primary', onClick: () => (profile ? submitDialog() : toast({ title: 'Save the business profile first', kind: 'info' })) })) : null);

  // ---- caller IDs ----
  const askCaller = () => {
    const number = field({ label: 'Phone number', name: 'callerId', placeholder: '01XXXXXXXXX', hint: 'The number customers will see when you call.' });
    const purpose = field({ label: 'What the number is used for', name: 'purposeNote', required: false });
    const submit = button({ label: 'Request approval', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault(); number.setError('');
      await busy(submit, async () => { try { await api.post(`${base}/caller-ids`, { callerId: number.input.value, ...(purpose.input.value ? { purposeNote: purpose.input.value } : {}) }); dialog.close(); toast({ title: 'Caller ID requested' }); await reload(); } catch (err) { number.setError(err.message); } });
    } }, number.el, purpose.el);
    const dialog = openModal({ title: 'Request a caller ID', description: 'A platform reviewer approves each number before it can be used on live calls.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  };
  const callerIds = ctx.can('integrations.read') ? section('Caller IDs', ids.required ? 'Live calls can only use an approved caller ID.' : 'Approval is not required on a private deployment.',
    dataTable({ testid: 'caller-id-table', rows: ids.items, empty: h('p', { class: 'muted' }, 'No caller IDs requested.'),
      columns: [{ label: 'Number', render: (c) => h('strong', null, c.callerId) }, { label: 'Status', render: (c) => statusBadge(c.status) }, { label: 'Note', render: (c) => c.decisionNote ?? c.purposeNote ?? '-' },
        { label: '', render: (c) => (ctx.can('integrations.manage') && c.status === 'pending' ? button({ label: 'Withdraw', size: 'sm', onClick: async () => { if (await confirmDialog({ title: `Withdraw ${c.callerId}?`, message: 'The request is removed.', confirmLabel: 'Withdraw', danger: true })) { await api.del(`${base}/caller-ids/${c.id}`); await reload(); } } }) : null) }] }),
    ctx.can('integrations.manage') && ver.verified ? h('div', null, button({ label: 'Request a caller ID', onClick: askCaller })) : (ids.required && !ver.verified ? h('p', { class: 'muted' }, 'Get the business verified to request a caller ID.') : null)) : null;

  mount(body, h('div', { class: 'stack' }, section('Business profile', 'Used for verification and printed on your invoices.', form), verification, callerIds));
}

export async function brandingTab(ctx, body) {
  const base = `/businesses/${ctx.active().businessId}`;
  const editable = ctx.can('business.update');
  const { branding } = await api.get(`${base}/branding`);
  let allowed = true;
  try { allowed = Boolean((await api.get(`${base}/billing`)).features?.custom_branding) || (await api.get(`${base}/billing`)).subscription.unlimited; } catch { allowed = true; }
  const name = field({ label: 'Display name', name: 'displayName', value: branding.displayName ?? '', required: false, hint: `Shown in the dashboard and in invitation emails. Default: ${branding.effectiveName}.`, readonly: !editable || !allowed });
  const color = h('input', { class: 'input color-input', type: 'color', value: branding.accentColor ?? '#5b5bf0', 'aria-label': 'Accent colour', disabled: !editable || !allowed });
  const email = field({ label: 'Support email', name: 'supportEmail', type: 'email', value: branding.supportEmail ?? '', required: false, readonly: !editable || !allowed });
  const phone = field({ label: 'Support phone', name: 'supportPhone', value: branding.supportPhone ?? '', required: false, readonly: !editable || !allowed });
  const logo = h('input', { class: 'input', type: 'file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': 'Logo file', disabled: !editable || !allowed });
  const preview = h('div', { class: 'brand-preview' }, branding.logoDataUrl ? h('img', { src: branding.logoDataUrl, alt: 'Current logo' }) : h('span', { class: 'muted' }, 'No logo'));
  const save = button({ label: 'Save branding', kind: 'primary', onClick: () => form.requestSubmit(), disabled: !editable || !allowed });
  const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
    e.preventDefault();
    await busy(save, async () => {
      try {
        const input = {}; if (name.input.value) input.displayName = name.input.value; input.accentColor = color.value; if (email.input.value) input.supportEmail = email.input.value; if (phone.input.value) input.supportPhone = phone.input.value;
        const file = logo.files[0];
        if (file) { if (file.size > UPLOAD_LIMITS.logoBytes) throw new Error(`The logo must be ${Math.floor(UPLOAD_LIMITS.logoBytes / 1000)} KB or smaller`); input.logo = { contentType: file.type, filename: file.name, dataBase64: await fileToBase64(file) }; }
        await api.put(`${base}/branding`, input); toast({ title: 'Branding saved' }); await ctx.refreshBranding?.(); await brandingTab(ctx, body);
      } catch (err) { toast({ title: 'Could not save branding', body: err.message, kind: 'bad' }); }
    });
  } }, !allowed ? banner('info', h('span', null, 'Custom branding is part of the Growth and Business plans. ', h('a', { href: '#/billing/plan' }, 'See plans'), '.')) : null,
  h('div', { class: 'grid grid-2' }, name.el, h('label', { class: 'field' }, h('span', { class: 'label' }, 'Accent colour'), color)), h('div', { class: 'grid grid-2' }, email.el, phone.el),
  h('div', { class: 'grid grid-2' }, h('label', { class: 'field' }, h('span', { class: 'label' }, 'Logo (PNG, JPEG or WebP, up to 150 KB)'), logo), h('div', { class: 'stack-sm' }, h('span', { class: 'label' }, 'Current logo'), preview)),
  editable && allowed ? h('div', { class: 'row-wrap' }, save, branding.logoDataUrl ? button({ label: 'Remove logo', onClick: async () => { try { await api.put(`${base}/branding`, { removeLogo: true }); await ctx.refreshBranding?.(); await brandingTab(ctx, body); } catch (e) { toast({ title: 'Could not remove', body: e.message, kind: 'bad' }); } } }) : null) : null);
  mount(body, section('Branding', 'How your workspace looks to your team: the name, colour and logo in the dashboard.', form));
  void emptyState;
}
