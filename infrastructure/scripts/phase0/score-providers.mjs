#!/usr/bin/env node
// Scores provider results against the section 6.1 selection gate.
// Usage: node score-providers.mjs [provider-results.json] [--strict]
// --strict exits with code 1 when the Phase 0 exit criterion is not met.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateProvider, rankProviders, meetsPhase0Exit, DEFAULT_EXIT_THRESHOLDS } from '../../../packages/provider-sdk/src/selection-gate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const strict = process.argv.includes('--strict');
const file = args[0] ?? path.join(root, 'docs/phase-0/data/provider-results.template.json');

const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const thresholds = data.exitThresholds ?? DEFAULT_EXIT_THRESHOLDS;
const ranked = rankProviders(data.providers.map(evaluateProvider));

console.log('Provider                         Verdict      Score  Real-network run');
for (const e of ranked) {
  const run = e.reliability ? `${e.reliability.successfulCalls}/${e.reliability.totalCalls}` : 'none';
  console.log(`${e.name.padEnd(32)} ${e.verdict.padEnd(12)} ${String(e.score).padStart(5)}  ${run}`);
  const open = e.hardGates.filter((g) => g.gate !== 'passed');
  if (open.length > 0) console.log(`  open hard gates: ${open.map((g) => `${g.id} (${g.gate})`).join(', ')}`);
}

const met = meetsPhase0Exit(ranked, thresholds);
console.log(`\nPhase 0 exit criterion (eligible provider with >= ${thresholds.minCalls} real-network calls at >= ${thresholds.minSuccessRate * 100}% success): ${met ? 'MET' : 'NOT MET'}`);
if (strict && !met) process.exit(1);
