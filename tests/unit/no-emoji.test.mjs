import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Project rule: no emoji anywhere in code, docs or UI.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', 'captures']);
const TEXT_EXT = new Set(['.md', '.mjs', '.js', '.ts', '.tsx', '.json', '.csv', '.yml', '.yaml', '.html', '.css', '.txt', '.example', '']);
const EMOJI = /\p{Extended_Pictographic}/u;

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(path.join(dir, entry.name));
    } else if (TEXT_EXT.has(path.extname(entry.name))) {
      yield path.join(dir, entry.name);
    }
  }
}

test('no emoji characters in any project text file', () => {
  const offenders = [];
  for (const file of walk(root)) {
    const text = fs.readFileSync(file, 'utf8');
    if (EMOJI.test(text)) offenders.push(path.relative(root, file));
  }
  assert.deepEqual(offenders, []);
});
