import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PROMPT_TEXT, LANGUAGES, LANGUAGE_CODES, PROMPT_SLOTS, VOICE_VARIABLES, fallbackChain, languageByCode, resolveLanguage } from '../../packages/contracts/src/index.mjs';
import {
  GREETINGS, PROMPT_PACKS, SYSTEM_LINE_PACKS, checkTranslations, digitsToEnglish, numberToEnglishWords, orderConfirmationTranslations, spokenAmountEn, spokenItemSummaryEn, spokenOrderNumberEn, spokenTimeEn,
  systemLine, translatableText, translationCoverage, translationFor,
} from '../../packages/language-kit/src/index.mjs';

test('English numbers are spoken as words, including the edges', () => {
  const cases = [[0, 'zero'], [7, 'seven'], [13, 'thirteen'], [21, 'twenty-one'], [100, 'one hundred'], [101, 'one hundred one'], [1200, 'one thousand two hundred'], [100000, 'one hundred thousand'], [2_500_000, 'two million five hundred thousand'], [999_999_999_999, 'nine hundred ninety-nine billion nine hundred ninety-nine million nine hundred ninety-nine thousand nine hundred ninety-nine']];
  for (const [n, words] of cases) assert.equal(numberToEnglishWords(n), words, String(n));
  assert.throws(() => numberToEnglishWords(-1), RangeError); assert.throws(() => numberToEnglishWords(1e12), RangeError); assert.throws(() => numberToEnglishWords(Number.NaN), RangeError);
});

test('order numbers, amounts, items and clock times in English', () => {
  assert.equal(digitsToEnglish('1a0'), 'one, zero'); assert.equal(spokenOrderNumberEn('ORD-10001'), 'one, zero, zero, zero, one');
  assert.equal(spokenOrderNumberEn('ORD-123456789012'), 'seven, eight, nine, zero, one, two', 'long references are shortened to the last six digits'); assert.equal(spokenOrderNumberEn('ABC'), '');
  assert.equal(spokenAmountEn(120000, 'BDT'), 'one thousand two hundred taka'); assert.equal(spokenAmountEn(120050, 'bdt'), 'one thousand two hundred taka and fifty paisa');
  assert.equal(spokenAmountEn(2500, 'USD'), 'twenty-five dollars'); assert.equal(spokenAmountEn(100, 'XYZ'), 'one XYZ'); assert.equal(spokenAmountEn(-5, 'BDT'), 'zero taka');
  assert.equal(spokenItemSummaryEn([]), 'items'); assert.equal(spokenItemSummaryEn([{ name: 'Shirt', quantity: 2 }]), 'two of Shirt');
  assert.equal(spokenItemSummaryEn([{ name: 'A', quantity: 1 }, { name: 'B', quantity: 3 }]), 'one of A and three of B'); assert.equal(spokenItemSummaryEn([1, 2, 3, 4].map((n) => ({ name: `P${n}`, quantity: 1 }))), 'four items');
  assert.equal(spokenTimeEn(0, 0), '12 AM'); assert.equal(spokenTimeEn(12, 30), '12:30 PM'); assert.equal(spokenTimeEn(15, 5), '3:05 PM'); assert.equal(spokenTimeEn(9, 0), '9 AM');
});

test('every language pack has the slots and variables of the Bangla script, and no text is empty', () => {
  const slots = PROMPT_SLOTS.map((s) => s.key).sort();
  assert.deepEqual(Object.keys(DEFAULT_PROMPT_TEXT).sort(), slots);
  for (const [code, pack] of Object.entries(PROMPT_PACKS)) {
    assert.deepEqual(Object.keys(pack).sort(), slots, `${code} has every slot`);
    for (const slot of PROMPT_SLOTS) {
      const text = pack[slot.key]; assert.ok(text.trim().length >= 3, `${code}/${slot.key} has wording`);
      for (const [, name] of text.matchAll(/\{([a-z_]+)\}/g)) assert.ok(slot.variables.includes(name), `${code}/${slot.key} uses only the variables of its slot (${name})`);
      for (const name of slot.variables.filter((x) => DEFAULT_PROMPT_TEXT[slot.key].includes(`{${x}}`))) assert.ok(text.includes(`{${name}}`), `${code}/${slot.key} keeps {${name}} like the Bangla wording`);
    }
    assert.ok(Object.values(VOICE_VARIABLES).length > 0);
  }
  assert.deepEqual(Object.keys(PROMPT_PACKS).sort(), LANGUAGE_CODES.filter((c) => c !== 'bn').sort(), 'every language of the catalog except Bangla has a pack');
});

test('the menu of every pack still names keys 1, 2 and 3 in the way of its language', () => {
  assert.match(PROMPT_PACKS.en.menu, /press 1.*press 2.*press 3/);
  for (const code of ['syl', 'ctg', 'rkt']) { const m = PROMPT_PACKS[code].menu; assert.ok(m.includes('এক') && m.includes('দুই') && m.includes('তিন'), `${code} names the three keys`); }
  for (const code of Object.keys(PROMPT_PACKS)) assert.ok(PROMPT_PACKS[code].intro.includes('{business_name}'), `${code}: the business is named first`);
});

test('the catalog is consistent: fallbacks end in Bangla, regional varieties need review, only Bangla has the assistant', () => {
  assert.deepEqual(LANGUAGE_CODES, ['bn', 'en', 'syl', 'ctg', 'rkt']);
  for (const l of LANGUAGES) { assert.ok(fallbackChain(l.code).length >= 1 && fallbackChain(l.code).at(-1) === (l.code === 'bn' ? 'bn' : 'bn'), `${l.code} ends in Bangla`); assert.equal(l.reviewRequiredForLive, l.kind === 'regional'); assert.equal(l.ai, l.code === 'bn'); }
  assert.deepEqual(fallbackChain('syl'), ['syl', 'bn']); assert.deepEqual(fallbackChain('xx'), []); assert.equal(languageByCode('en').spokenNumbers, 'en'); assert.equal(languageByCode('ctg').spokenNumbers, 'bn');
  assert.ok(Object.keys(GREETINGS).every((c) => LANGUAGE_CODES.includes(c)));
});

test('resolving a language: requested, fallback, default, and the live review gate', () => {
  const base = { enabled: ['bn', 'en', 'syl'], reviewed: [], live: false };
  assert.deepEqual(resolveLanguage({ ...base, requested: 'en' }), { language: 'en', requested: 'en', reason: 'requested', skipped: [] });
  assert.equal(resolveLanguage({ ...base, requested: 'syl' }).language, 'syl', 'in test an unreviewed regional variety is allowed');
  assert.deepEqual(resolveLanguage({ ...base, requested: 'syl', live: true }), { language: 'bn', requested: 'syl', reason: 'fallback', skipped: [{ code: 'syl', why: 'needs_review' }] });
  assert.equal(resolveLanguage({ ...base, requested: 'syl', live: true, reviewed: ['syl'] }).language, 'syl');
  assert.deepEqual(resolveLanguage({ ...base, requested: 'rkt' }).skipped, [{ code: 'rkt', why: 'not_enabled' }]); assert.equal(resolveLanguage({ ...base, requested: 'rkt' }).language, 'bn');
  assert.equal(resolveLanguage({ ...base, requested: null, defaultLanguage: 'en' }).language, 'en'); assert.equal(resolveLanguage({ ...base, requested: 'zz', defaultLanguage: 'en' }).reason, 'default');
  assert.equal(resolveLanguage({ enabled: [], requested: 'en', live: true, reviewed: [] }).language, 'bn', 'Bangla is the last resort even when nothing is enabled');
  assert.equal(resolveLanguage({ ...base, requested: null, defaultLanguage: 'rkt', live: true }).language, 'bn', 'a default that cannot be used falls back too');
});

test('platform lines exist for every language but Bangla', () => {
  for (const code of Object.keys(PROMPT_PACKS)) for (const key of ['invalid_input', 'no_input', 'goodbye', 'transfer_failed']) assert.ok(systemLine(code, key)?.length > 3, `${code}/${key}`);
  assert.equal(systemLine('bn', 'goodbye'), null); assert.equal(Object.keys(SYSTEM_LINE_PACKS).length, 4);
});

test('translations: the wording of a language, the check and the coverage report', () => {
  assert.equal(translationFor({ en: 'Hello' }, 'en'), 'Hello'); assert.equal(translationFor({ en: '  ' }, 'en'), null); assert.equal(translationFor({ en: 'x' }, 'bn'), null); assert.equal(translationFor(undefined, 'en'), null);
  assert.deepEqual(translatableText({ type: 'voice_prompt', config: { text: 'a' } }), { field: 'text', text: 'a' }); assert.equal(translatableText({ type: 'wait', config: {} }), null); assert.equal(translatableText({ type: 'voice_prompt', config: { text: ' ' } }), null);
  const codes = LANGUAGE_CODES;
  assert.deepEqual(checkTranslations({ en: 'ok', syl: 'ok' }, { codes }), []); assert.equal(checkTranslations({ bn: 'x' }, { codes }).length, 1); assert.equal(checkTranslations({ xx: 'x' }, { codes }).length, 1);
  assert.equal(checkTranslations({ en: 5 }, { codes }).length, 1); assert.equal(checkTranslations({ en: 'x'.repeat(601) }, { codes }).length, 1); assert.equal(checkTranslations([], { codes }).length, 1); assert.deepEqual(checkTranslations(undefined, { codes }), []);
  const def = { nodes: [{ id: 'a', type: 'voice_prompt', label: 'A', config: { text: 'x', translations: { en: 'y' } } }, { id: 'b', type: 'dtmf_input', label: 'B', config: { prompt: 'p' } }, { id: 'c', type: 'wait', config: {} }] };
  const cov = translationCoverage(def, ['bn', 'en', 'syl']);
  assert.equal(cov.boxes, 2); assert.deepEqual(cov.languages, ['en', 'syl']); assert.equal(cov.missing, 3); assert.equal(cov.complete, 0.25); assert.deepEqual(cov.rows, [{ nodeId: 'a', label: 'A', type: 'voice_prompt', missing: ['syl'] }, { nodeId: 'b', label: 'B', type: 'dtmf_input', missing: ['en', 'syl'] }]);
  assert.equal(translationCoverage({ nodes: [] }, ['en']).complete, 1);
});

test('the official order confirmation translations are built from the packs', () => {
  const all = orderConfirmationTranslations();
  assert.deepEqual(Object.keys(all).sort(), ['intro', 'menu', 'said_busy', 'said_cancel', 'said_ok']);
  for (const code of Object.keys(PROMPT_PACKS)) { assert.ok(all.intro[code].includes('{business_name}')); assert.equal(all.menu[code], PROMPT_PACKS[code].menu); }
  assert.deepEqual(Object.keys(orderConfirmationTranslations(['en']).menu), ['en']);
});
