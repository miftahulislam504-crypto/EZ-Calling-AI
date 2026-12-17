#!/usr/bin/env node
// Streaming proof of concept (plan section 5.2, Phase 6 first item "media streaming provider proof of concept").
//
// A two-way AI conversation needs the call audio as a stream, not one prompt and one answer at a time. Whether a provider can do that for Bangladesh
// mobile calls, and fast enough to feel like a conversation, is only known by measuring it on a real call. This script is the judge for that measurement.
// It does not connect to any provider and it never claims a provider passes.
//
//   node infrastructure/scripts/phase6/streaming-poc.mjs --template > turns.json      # shape of the file to fill in
//   node infrastructure/scripts/phase6/streaming-poc.mjs --judge turns.json [--report docs/phase-6/streaming-poc/report.md] [--provider "Name of the provider"]
//   node infrastructure/scripts/phase6/streaming-poc.mjs --self-check                  # checks the judge itself with made-up numbers; proves nothing about a provider
//
// turns.json is a list of turns measured on real calls, in milliseconds, each broken into the five stages of the budget
// (docs/phase-6/streaming-poc.md says exactly where each timestamp comes from). At least 30 turns are needed, on at least two phone networks.
import fs from 'node:fs';
import path from 'node:path';
import { LATENCY_BUDGET, createTurnTaker, judgeStreamingPoc } from '../../../packages/ai-agent/src/index.mjs';

const STAGES = ['endpointing', 'speechToText', 'languageModel', 'textToSpeech', 'network'];

export function templateTurns() {
  return Array.from({ length: 3 }, (_, i) => ({ call: `call-${i + 1}`, network: 'operator-name', endpointing: 0, speechToText: 0, languageModel: 0, textToSpeech: 0, networkMs: 0, bargeIn: false, note: 'fill in from the call log' }))
    .map(({ networkMs, network, ...rest }) => ({ ...rest, operator: network, network: networkMs }));
}

/** Check what was measured is complete, then judge it. Returns the verdict plus the problems with the file itself. */
export function judgeFile(turns, { minNetworks = 2 } = {}) {
  const problems = [];
  if (!Array.isArray(turns) || turns.length === 0) return { verdict: null, problems: ['The file must be a non-empty list of turns.'] };
  turns.forEach((t, i) => { for (const s of STAGES) if (!Number.isFinite(t[s]) || t[s] < 0) problems.push(`turn ${i + 1}: ${s} must be a number of milliseconds`); });
  const operators = new Set(turns.map((t) => t.operator).filter(Boolean));
  if (operators.size < minNetworks) problems.push(`measured on ${operators.size} phone network(s); at least ${minNetworks} are needed (write the network in "operator")`);
  if (problems.length) return { verdict: null, problems };
  const verdict = judgeStreamingPoc(turns);
  const bargeIns = turns.filter((t) => t.bargeIn);
  return { verdict, problems: [], operators: [...operators], bargeIns: bargeIns.length };
}

/** Markdown report for the project's records. */
export function reportOf({ verdict, operators, bargeIns }, { provider = 'not named' } = {}) {
  const row = (k) => `| ${k} | ${verdict.stages[k].p95} ms | ${verdict.stages[k].budget} ms | ${verdict.stages[k].ok ? 'within' : 'over'} |`;
  return [`# Streaming proof of concept: ${provider}`, '', `Result: **${verdict.passed ? 'within the budget' : 'over the budget'}**`, '',
    `${verdict.turns} turns on ${operators.length} network(s): ${operators.join(', ')}. Median turn ${verdict.p50} ms, 95th percentile ${verdict.p95} ms (budget ${LATENCY_BUDGET.total} ms). ${bargeIns} turn(s) were interrupted by the customer.`, '',
    '| Stage | 95th percentile | Budget | |', '|---|---|---|---|', ...STAGES.map(row), '', ...(verdict.reasons.length ? ['## Why it did not pass', '', ...verdict.reasons.map((r) => `- ${r}`), ''] : []),
    '## What this does and does not show', '', 'It shows the measured latency of this provider on these calls. It does not show that Bangla speech recognition is accurate (that is the evaluation gate), that the provider is reliable at volume, or that a call is allowed (that is the legal check).', ''].join('\n');
}

/** Made-up numbers to prove the judge and the turn taker work. These say nothing about any provider. */
export function selfCheck() {
  const good = Array.from({ length: 40 }, (_, i) => ({ operator: i % 2 ? 'net-a' : 'net-b', endpointing: 500, speechToText: 250, languageModel: 600, textToSpeech: 200, network: 150 }));
  const slow = good.map((t) => ({ ...t, languageModel: 1400 }));
  const taker = createTurnTaker(); taker.listen();
  const events = []; for (let at = 0; at <= 1500; at += 100) events.push(...taker.push({ at, voice: at >= 200 && at <= 900 }));
  const checks = [
    ['a run inside the budget passes', judgeFile(good).verdict?.passed === true],
    ['a run with a slow model fails and says which stage', judgeFile(slow).verdict?.passed === false && judgeFile(slow).verdict.reasons.some((r) => r.includes('languageModel'))],
    ['too few turns is refused', judgeFile(good.slice(0, 5)).verdict?.passed === false],
    ['one phone network is refused', judgeFile(good.map((t) => ({ ...t, operator: 'only' }))).problems.length > 0],
    ['a missing stage is refused', judgeFile([{ operator: 'a', endpointing: 1 }, { operator: 'b', endpointing: 1 }]).problems.length > 0],
    ['the turn taker ends a sentence after the silence', events.map((e) => e.type).join() === 'speech_start,speech_end'],
  ];
  return checks.map(([name, ok]) => ({ name, ok }));
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes('--template')) { console.log(JSON.stringify(templateTurns(), null, 2)); return 0; }
  if (argv.includes('--self-check')) {
    const results = selfCheck(); for (const r of results) console.log(`${r.ok ? 'ok     ' : 'FAILED '} ${r.name}`);
    return results.every((r) => r.ok) ? 0 : 1;
  }
  const file = arg('--judge');
  if (!file) { console.error('Use --template, --judge <turns.json> or --self-check. See the header of this file.'); return 2; }
  const result = judgeFile(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!result.verdict) { for (const p of result.problems) console.error(`Problem: ${p}`); return 2; }
  const report = reportOf(result, { provider: arg('--provider') ?? 'not named' });
  const out = arg('--report'); if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, report); console.log(`Report written to ${out}`); }
  console.log(report);
  return result.verdict.passed ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
