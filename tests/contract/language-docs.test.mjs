import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_PROMPT_TEXT, LANGUAGES, MARKET_RULES, PROMPT_SLOTS, SDKS } from '../../packages/contracts/src/index.mjs';
import { PROMPT_PACKS, SYSTEM_LINE_PACKS } from '../../packages/language-kit/src/index.mjs';

const read = (p) => fs.readFileSync(p, 'utf8');
const cell = (s) => String(s).replace(/\|/g, '\\|');

test('the language review sheet lists every line of every language, exactly as the code has it', () => {
  const sheet = read('docs/phase-8/language-review.md');
  for (const l of LANGUAGES.filter((x) => x.code !== 'bn')) {
    assert.ok(sheet.includes(`## ${l.label} (${l.nativeName})`), `${l.label} has a section`);
    for (const slot of PROMPT_SLOTS) assert.ok(sheet.includes(cell(PROMPT_PACKS[l.code][slot.key])), `${l.code}/${slot.key} is in the sheet`);
    for (const [key, text] of Object.entries(SYSTEM_LINE_PACKS[l.code])) assert.ok(sheet.includes(cell(text)), `${l.code}/${key} is in the sheet`);
  }
  for (const slot of PROMPT_SLOTS) assert.ok(sheet.includes(cell(DEFAULT_PROMPT_TEXT[slot.key])), `the standard Bangla ${slot.key} is shown beside each translation`);
  assert.ok(sheet.includes('## Review record'));
});

test('the marketplace and language documents state the rules the code enforces, and the SDK documents exist for every SDK', () => {
  const market = read('docs/phase-8/marketplace.md'); const langs = read('docs/phase-8/languages.md');
  for (const rule of MARKET_RULES) assert.ok(market.includes(rule), `marketplace.md carries the rule: ${rule.slice(0, 50)}`);
  for (const l of LANGUAGES) assert.ok(langs.includes(`\`${l.code}\``), `languages.md names ${l.code}`);
  assert.match(langs, /Bangla script/); assert.match(langs, /named person/); assert.match(langs, /AI assistant/);
  for (const sdk of SDKS) { assert.ok(fs.existsSync(sdk.docs), `${sdk.docs} exists`); assert.ok(read(sdk.docs).includes(sdk.packageName), `${sdk.docs} names the package`); assert.ok(read(sdk.docs).includes(sdk.version), `${sdk.docs} names the version`); }
  assert.ok(read('docs/sdk/README.md').includes('Preview release'));
});
