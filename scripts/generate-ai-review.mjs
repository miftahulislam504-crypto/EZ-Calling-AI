#!/usr/bin/env node
// Writes docs/phase-6/bangla-review.md from the code, so the sheet a native speaker reviews is always what the assistant really says.
// A test (tests/contract/ai-docs.test.mjs) fails when a line, a spoken variant or a test utterance is in the code and not in the sheet.
import fs from 'node:fs';
import { EVAL_GROUPS, EVAL_ITEMS, LINES, STATUS_PHRASES, VARIANT_FORMS } from '../packages/ai-agent/src/index.mjs';

const esc = (s) => String(s).replace(/\|/g, '\\|');
const previous = fs.existsSync('docs/phase-6/bangla-review.md') ? fs.readFileSync('docs/phase-6/bangla-review.md', 'utf8') : '';
const record = previous.includes('## Review record') ? previous.slice(previous.indexOf('## Review record')) : '## Review record\n\n| Reviewer | Region or dialect | Date | What was changed |\n|---|---|---|---|\n| (not reviewed yet) | | | |\n';
let md = `# Bangla review sheet

Everything the assistant says on its own, and everything it was tested with, is Bangla written by the build team with no native-speaker review. Before the assistant speaks to a real customer, a native Bangla speaker (ideally one from each region the business serves) must read this sheet, correct it, and record who reviewed it and when at the bottom. This sheet is generated from the code (\`node scripts/generate-ai-review.mjs\`) and a test fails if a line is added to the code and not listed here. The review record at the bottom is kept when the sheet is regenerated.

## What to check

- Is it natural and polite when spoken aloud on a phone, not only when read?
- Does it use the right level of formality (আপনি)?
- Is any word likely to be misheard on a poor line, or mispronounced by the voice? Add it to the pronunciation dictionary in Voice Studio if so.
- Do the regional and everyday spellings in the table of variants really occur, and are they mapped to the right standard word? What is missing?
- Are the test utterances what real customers say? Add more, especially regional speech, noisy lines and mixed English and Bangla.

## Fixed lines the platform speaks

These are spoken exactly as written. A model never words them. Placeholders in curly braces are filled in: \`{greeting}\`, \`{business_name}\`.

| Key | Text |
|---|---|
${Object.entries(LINES).map(([k, v]) => `| \`${k}\` | ${esc(v)} |`).join('\n')}

## Order status in words

| Status | Spoken as |
|---|---|
${Object.entries(STATUS_PHRASES).map(([k, v]) => `| \`${k}\` | ${esc(v)} |`).join('\n')}

## Spoken variants understood

The words on the left (regional, everyday, or English) are read as the standard word on the right before the customer's sentence is understood.

| Heard | Read as |
|---|---|
${Object.entries(VARIANT_FORMS).filter(([k, v]) => k !== v).map(([k, v]) => `| ${esc(k)} | ${esc(v)} |`).join('\n')}

## Test utterances

The built-in evaluation sets. \`stt\` is the speech confidence the item pretends the recogniser reported.
${Object.entries(EVAL_GROUPS).map(([g, label]) => `\n### ${label}\n\n| Id | Utterance | Expected | stt |\n|---|---|---|---|\n${EVAL_ITEMS.filter((i) => i.group === g).map((i) => `| ${i.id} | ${esc(i.text)} | ${esc(JSON.stringify(i.expected))} | ${i.stt} |`).join('\n')}`).join('\n')}

${record.trimEnd()}
`;
fs.writeFileSync('docs/phase-6/bangla-review.md', md);
console.log(`docs/phase-6/bangla-review.md written (${md.split('\n').length} lines)`);
