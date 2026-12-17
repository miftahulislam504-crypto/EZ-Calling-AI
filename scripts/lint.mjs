#!/usr/bin/env node
// Repository lint with no dependencies. Enforces the architecture and security rules in docs/coding-standards.md.
import fs from 'node:fs';
import path from 'node:path';

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}\u{FE0F}\u{200D}]/u;
const SKIP_DIRS = new Set(['node_modules', '.git', 'data', 'captures', 'screenshots']);
const TEXT_EXT = new Set(['.mjs', '.js', '.json', '.md', '.css', '.html', '.sql', '.prisma', '.yml', '.yaml', '.toml', '.txt', '.example']);

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

/** @returns {string[]} violations as "file:line rule message" */
export function lintRepo(root = '.') {
  const out = [];
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const add = (file, line, rule, message) => out.push(`${rel(file)}:${line} [${rule}] ${message}`);

  for (const file of walk(root)) {
    const r = rel(file);
    const ext = path.extname(file);
    if (!TEXT_EXT.has(ext) && !r.endsWith('.env.example') && !r.endsWith('.gitignore')) continue;
    if (r.startsWith('docs/plan/') || r === 'docs/openapi.json') continue;
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split('\n');
    const isCode = ['.mjs', '.js'].includes(ext);
    const inApiSrc = r.startsWith('apps/api/src/');
    const inPackageSrc = /^packages\/[^/]+\/src\//.test(r);
    const inDashboard = r.startsWith('apps/dashboard/public/') && ext === '.js';

    lines.forEach((line, i) => {
      const n = i + 1;
      if (EMOJI.test(line)) add(file, n, 'no-emoji', 'emoji are not allowed anywhere in the project');
      if (/\t/.test(line) && ext !== '.sql' && !r.endsWith('Makefile')) add(file, n, 'no-tabs', 'use spaces, not tabs');
      if (isCode && !r.startsWith('tests/')) {
        if (/\bconsole\.(log|warn|error|debug|info)\b/.test(line) && (inApiSrc || inPackageSrc || inDashboard)) add(file, n, 'no-console', 'use the structured logger');
        if (/\beval\s*\(|new Function\s*\(/.test(line)) add(file, n, 'no-eval', 'dynamic code execution is not allowed');
      }
      if (inDashboard) {
        if (/\.(innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write/.test(line)) add(file, n, 'no-html-injection', 'build DOM nodes with the h() helper; never inject HTML strings');
        if (/\bstyle\s*=\s*["'`]|setAttribute\(\s*['"]style/.test(line)) add(file, n, 'csp-inline-style', 'inline styles violate the content security policy; use classes or CSS variables');
      }
      if ((inApiSrc || inPackageSrc) && /process\.env/.test(line) && !r.startsWith('packages/config/') && r !== 'apps/api/src/main.mjs') add(file, n, 'env-access', 'read configuration through @vap/config only');
    });

    if (isCode && (inApiSrc || inPackageSrc || r.startsWith('apps/dashboard/'))) {
      const base = path.basename(file);
      if (!/^[a-z0-9][a-z0-9.-]*\.(mjs|js)$/.test(base)) add(file, 1, 'file-name', 'use kebab-case file names');
    }

    // Import boundaries.
    if (isCode) {
      const imports = [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
      const lineOf = (spec) => lines.findIndex((l) => l.includes(spec)) + 1;
      for (const spec of imports) {
        if (!spec.startsWith('.')) continue;
        const target = rel(path.resolve(path.dirname(file), spec));
        const moduleMatch = /^apps\/api\/src\/modules\/([^/]+)\//.exec(r);
        const targetModule = /^apps\/api\/src\/modules\/([^/]+)\//.exec(`${target}/`);
        if (moduleMatch && targetModule && moduleMatch[1] !== targetModule[1]) add(file, lineOf(spec), 'module-boundary', `module "${moduleMatch[1]}" must not import module "${targetModule[1]}"; call it through core.services`);
        if (moduleMatch && /^apps\/api\/src\/storage\//.test(target)) add(file, lineOf(spec), 'module-boundary', 'modules reach storage through core.db, not by importing it');
        if (/^packages\//.test(r) && /^apps\//.test(target)) add(file, lineOf(spec), 'package-boundary', 'packages must not import from apps');
        if (/^packages\/([^/]+)\//.test(r) && /^packages\/([^/]+)\//.test(target) && r.split('/')[1] !== target.split('/')[1]) add(file, lineOf(spec), 'package-boundary', 'packages must not import other packages directly; pass dependencies in');
        if (r.startsWith('apps/dashboard/') && /^apps\/api\//.test(target)) add(file, lineOf(spec), 'app-boundary', 'the dashboard must not import API code');
        if (inApiSrc && /^packages\//.test(target) && r !== 'apps/api/src/common/platform.mjs') add(file, lineOf(spec), 'platform-barrel', 'import shared packages through common/platform.mjs');
      }
    }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = lintRepo('.');
  if (problems.length) { console.error(`Lint failed (${problems.length}):\n${problems.join('\n')}`); process.exit(1); }
  console.log('Lint passed.');
}
