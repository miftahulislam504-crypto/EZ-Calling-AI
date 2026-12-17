import { h, icon, button, busy, field, banner, applyFieldErrors, copyText, toast, mount } from '../lib/ui.js';
import { api, ApiError } from '../lib/api.js';
import { PRODUCT_NAME } from '../lib/brand.js';

const groups = (secret) => secret.match(/.{1,4}/g).join(' ');

function downloadCodes(codes) {
  const blob = new Blob([`${PRODUCT_NAME} recovery codes\nKeep these somewhere safe. Each code works once.\n\n${codes.join('\n')}\n`], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: 'ez-calling-ai-recovery-codes.txt' });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Three-step two-step verification setup: add key, confirm code, store recovery codes. */
export function mfaSetup({ onDone }) {
  const root = h('div', { class: 'stack' });
  const stepper = (n) => h('div', { class: 'steps', 'aria-label': `Step ${n} of 3` },
    ...[['1', 'Add key'], ['2', 'Verify'], ['3', 'Recovery codes']].flatMap(([i, label], idx) => [
      idx > 0 && h('span', { class: 'step-sep' }),
      h('span', { class: `step ${Number(i) === n ? 'active' : Number(i) < n ? 'done' : ''}` }, h('i', null, Number(i) < n ? icon('check', { size: 12 }) : i), label),
    ]));

  async function stepStart() {
    mount(root, stepper(1), h('div', { class: 'skeleton sk-block' }));
    let start;
    try { start = await api.post('/auth/mfa/enroll/start'); } catch (e) { mount(root, banner('bad', e.message)); return; }
    const next = button({ label: 'I have added the key', kind: 'primary', onClick: () => stepVerify() });
    mount(root, stepper(1),
      h('p', null, 'Open an authenticator app (Google Authenticator, Microsoft Authenticator, Authy, 1Password) and add a new time-based account using this key.'),
      h('div', { class: 'secret-box', 'aria-label': 'Setup key' }, groups(start.secret)),
      h('div', { class: 'row-wrap' },
        button({ label: 'Copy key', iconName: 'copy', size: 'sm', onClick: () => copyText(start.secret, 'Key copied') }),
        h('a', { class: 'btn btn-sm', href: start.otpauthUri }, icon('key', { size: 16 }), 'Open in authenticator app')),
      h('div', { class: 'hint muted' }, 'Choose "time-based" and keep the default settings (6 digits, 30 seconds).'),
      h('div', { class: 'row' }, h('div', { class: 'spacer' }), next));
  }

  function stepVerify() {
    const code = field({ label: 'Six-digit code', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, cls: 'input-code', placeholder: '000000' });
    const submit = button({ label: 'Verify and enable', kind: 'primary', type: 'submit' });
    const form = h('form', { class: 'stack', novalidate: true, onSubmit: async (e) => {
      e.preventDefault();
      code.setError('');
      await busy(submit, async () => {
        try {
          const result = await api.post('/auth/mfa/enroll/confirm', { code: code.input.value.trim() });
          stepCodes(result.recoveryCodes);
        } catch (err) {
          if (!(err instanceof ApiError) || !applyFieldErrors(err, { code })) code.setError(err.message);
        }
      });
    } }, stepper(2), h('p', null, 'Enter the current code shown in your authenticator app.'), code.el, h('div', { class: 'row' }, button({ label: 'Back', onClick: () => stepStart() }), h('div', { class: 'spacer' }), submit));
    mount(root, form);
    code.input.focus();
  }

  function stepCodes(codes) {
    const finish = button({ label: 'I have saved these codes', kind: 'primary', onClick: () => { toast({ title: 'Two-step verification is on' }); onDone(); } });
    mount(root, stepper(3),
      banner('warn', h('strong', null, 'Save these recovery codes now. '), 'They are shown only once. Each code can be used one time if you lose access to your authenticator.'),
      h('div', { class: 'codes' }, ...codes.map((c) => h('span', null, c))),
      h('div', { class: 'row-wrap' },
        button({ label: 'Copy all', iconName: 'copy', size: 'sm', onClick: () => copyText(codes.join('\n'), 'Recovery codes copied') }),
        button({ label: 'Download', iconName: 'download', size: 'sm', onClick: () => downloadCodes(codes) })),
      h('div', { class: 'row' }, h('div', { class: 'spacer' }), finish));
  }

  stepStart();
  return root;
}
