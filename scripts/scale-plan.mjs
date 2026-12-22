#!/usr/bin/env node
// Sizing estimate for a deployment. Usage:
//   npm run scale:plan -- --orders-per-day 2000 [--provider-concurrency-limit 30] [--peak-hour-share 0.2] [--connected-seconds 45] [--json]
// Every option is an assumption name from packages/scale-kit, written with dashes.
import { sizeDeployment } from '../packages/scale-kit/src/index.mjs';

const args = process.argv.slice(2);
const input = {};
let json = false;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--json') { json = true; continue; }
  if (!args[i].startsWith('--') || args[i + 1] === undefined) { console.error(`Unexpected argument: ${args[i]}`); process.exit(2); }
  input[args[i].slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = Number(args[i + 1]);
  i += 1;
}
try {
  const plan = sizeDeployment(/** @type {any} */ (input));
  if (json) console.log(JSON.stringify(plan, null, 2));
  else {
    console.log(`Sizing for ${plan.ordersPerDay} orders a day\n`);
    console.log('Busiest hour'); for (const [k, v] of Object.entries(plan.peak)) console.log(`  ${k.padEnd(22)} ${v}`);
    console.log('\nRecommended'); for (const [k, v] of Object.entries(plan.recommended)) console.log(`  ${k.padEnd(22)} ${v}`);
    for (const w of plan.warnings) console.log(`\nWarning: ${w}`);
    console.log(`\n${plan.note}`);
  }
} catch (error) { console.error(error.message); process.exit(2); }
