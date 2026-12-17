import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lintRepo } from '../../scripts/lint.mjs';

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-'));
  for (const [name, content] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), content); }
  return root;
}

test('the repository passes its own lint rules', () => {
  assert.deepEqual(lintRepo('.'), []);
});

test('module boundaries: one API module may not import another, storage, or shared packages directly', () => {
  const root = fixture({
    'apps/api/src/modules/a/x.mjs': "import { y } from '../b/y.mjs';\nimport { db } from '../../storage/db.mjs';\nimport { p } from '../../../../../packages/security/src/index.mjs';\n",
    'apps/api/src/modules/b/y.mjs': 'export const y = 1;\n',
    'apps/api/src/storage/db.mjs': 'export const db = 1;\n',
    'packages/security/src/index.mjs': 'export const p = 1;\n',
  });
  const rules = lintRepo(root).map((v) => /\[(.*?)\]/.exec(v)[1]);
  assert.deepEqual(rules.sort(), ['module-boundary', 'module-boundary', 'platform-barrel']);
});

test('package and app boundaries', () => {
  const root = fixture({
    'packages/a/src/index.mjs': "import '../../b/src/index.mjs';\nimport '../../../apps/api/src/app.mjs';\n",
    'packages/b/src/index.mjs': 'export {};\n',
    'apps/api/src/app.mjs': 'export {};\n',
    'apps/dashboard/public/app.js': "import '../../api/src/app.mjs';\n",
  });
  const rules = lintRepo(root).map((v) => /\[(.*?)\]/.exec(v)[1]).sort();
  assert.deepEqual(rules, ['app-boundary', 'package-boundary', 'package-boundary']);
});

test('dashboard code may not inject HTML, use inline styles, or log to the console', () => {
  const root = fixture({ 'apps/dashboard/public/ui.js': "el.innerHTML = x;\nel.setAttribute('style', 'a');\nconsole.log(1);\neval('1');\n" });
  assert.deepEqual(lintRepo(root).map((v) => /\[(.*?)\]/.exec(v)[1]).sort(), ['csp-inline-style', 'no-console', 'no-eval', 'no-html-injection']);
});

test('emoji, tabs, direct env access and non kebab-case file names are rejected', () => {
  const root = fixture({
    'docs/a.md': 'hello \u{1F600}\n',
    'apps/api/src/Bad_Name.mjs': "const x = process.env.FOO;\n\tconst y = 1;\n",
  });
  const rules = lintRepo(root).map((v) => /\[(.*?)\]/.exec(v)[1]).sort();
  assert.deepEqual(rules, ['env-access', 'file-name', 'no-emoji', 'no-tabs']);
});
