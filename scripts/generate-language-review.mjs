#!/usr/bin/env node
// Writes docs/phase-8/language-review.md from the code, so the sheet a native speaker reviews is always what the platform really says in English,
// Sylheti, Chittagonian and Rangpuri. A test (tests/contract/language-docs.test.mjs) fails when a line is in the code and not in the sheet.
import fs from 'node:fs';
import { DEFAULT_PROMPT_TEXT, LANGUAGES, PROMPT_SLOTS } from '../packages/contracts/src/index.mjs';
import { PROMPT_PACKS, SYSTEM_LINE_PACKS, GREETINGS } from '../packages/language-kit/src/index.mjs';

const esc = (s) => String(s).replace(/\|/g, '\\|');
const file = 'docs/phase-8/language-review.md';
const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
const record = previous.includes('## Review record') ? previous.slice(previous.indexOf('## Review record')) : '## Review record\n\n| Language | Reviewer | Region or dialect | Date | What was changed |\n|---|---|---|---|---|\n| | | | | |\n';
let md = `# Language review sheet

Everything the platform says in a language other than standard Bangla is listed here, exactly as it is in the code. The wording of English and of the three regional varieties
was written by the build team with no native speaker. Regional wording in particular is an approximation of speech that is mostly not written down.

Live calls use a regional variety only after a named person of the workspace records a review on the Languages tab of Voice Studio. Test calls use it at once. Give this sheet to a native speaker of each variety.

## What to check

- Would a person from that region say it this way on the phone? Is it natural, polite and not comic?
- Is the level of respect right for a stranger calling about an order?
- Does the wording keep the same meaning as the standard Bangla line next to it (who is calling, what is asked, which key does what)?
- Is any word likely to be misheard on a poor line, or misread by the standard Bangla voice that speaks it? Add such words to the pronunciation dictionary in Voice Studio.
- Is the spelling in Bangla script the one a reader from the region would expect?

Placeholders in curly braces are filled in by the platform: \`{greeting}\`, \`{business_name}\`, \`{order_number}\`, \`{item_summary}\`, \`{total_amount}\`.

## Greeting at the start of a call

| Language | Greeting |
|---|---|
${LANGUAGES.map((l) => `| ${l.label} | ${esc(GREETINGS[l.code])} |`).join('\n')}
`;
for (const l of LANGUAGES.filter((x) => x.code !== 'bn')) {
  md += `\n## ${l.label} (${l.nativeName}), ${l.region}\n\n${l.note}\n\n### Fixed prompts\n\n| Prompt | Standard Bangla | ${l.label} |\n|---|---|---|\n${PROMPT_SLOTS.map((s) => `| ${s.label} (\`${s.key}\`) | ${esc(DEFAULT_PROMPT_TEXT[s.key])} | ${esc(PROMPT_PACKS[l.code][s.key])} |`).join('\n')}\n\n### Lines the platform speaks itself\n\n| Moment | ${l.label} |\n|---|---|\n${Object.entries(SYSTEM_LINE_PACKS[l.code]).map(([k, v]) => `| \`${k}\` | ${esc(v)} |`).join('\n')}\n`;
}
md += `\n${record}`;
fs.writeFileSync(file, md);
console.log(`${file} written`);
