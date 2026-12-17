// Phase 6: the judge for the streaming proof of concept (infrastructure/scripts/phase6/streaming-poc.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { judgeFile, reportOf, selfCheck, templateTurns } from '../../infrastructure/scripts/phase6/streaming-poc.mjs';

const run = (args) => { try { return { code: 0, out: execFileSync('node', ['infrastructure/scripts/phase6/streaming-poc.mjs', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { code: e.status, out: `${e.stdout}${e.stderr}` }; } };
const turns = (n, over = {}) => Array.from({ length: n }, (_, i) => ({ operator: i % 2 ? 'net-a' : 'net-b', endpointing: 500, speechToText: 250, languageModel: 600, textToSpeech: 200, network: 150, ...over }));

test('the judge checks itself with made-up numbers', () => { for (const c of selfCheck()) assert.ok(c.ok, c.name); assert.equal(run(['--self-check']).code, 0); });

test('a file of turns is judged; incomplete files are refused with the reason', () => {
  assert.equal(judgeFile(turns(40)).verdict.passed, true);
  assert.equal(judgeFile(turns(40, { languageModel: 1500 })).verdict.passed, false);
  assert.match(judgeFile(turns(40, { operator: 'one' })).problems[0], /at least 2 are needed/);
  assert.match(judgeFile([{ operator: 'a', endpointing: 'slow' }, { operator: 'b' }]).problems.join(' '), /must be a number of milliseconds/);
  assert.match(judgeFile([]).problems[0], /non-empty/);
  assert.equal(templateTurns().length, 3);
});

test('the report says what was measured, what is over, and what it does not show', () => {
  const result = judgeFile(turns(40, { network: 900 }));
  const md = reportOf(result, { provider: 'Example provider' });
  assert.match(md, /Example provider/); assert.match(md, /over the budget/); assert.match(md, /network p95 900 ms is over its budget of 250 ms/); assert.match(md, /does not show that Bangla speech recognition is accurate/);
});

test('from the command line: a pass exits 0, a miss exits 1, a bad file exits 2, and the report is written', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poc-'));
  const good = path.join(dir, 'good.json'); const slow = path.join(dir, 'slow.json'); const bad = path.join(dir, 'bad.json'); const report = path.join(dir, 'out', 'report.md');
  fs.writeFileSync(good, JSON.stringify(turns(40))); fs.writeFileSync(slow, JSON.stringify(turns(40, { endpointing: 2000 }))); fs.writeFileSync(bad, JSON.stringify(turns(40, { operator: 'x' })));
  const ok = run(['--judge', good, '--provider', 'Example', '--report', report]); assert.equal(ok.code, 0); assert.ok(fs.existsSync(report));
  assert.equal(run(['--judge', slow]).code, 1); assert.equal(run(['--judge', bad]).code, 2); assert.equal(run([]).code, 2);
});
