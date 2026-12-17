import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PRODUCT_NAME, PRODUCT_TAGLINE } from '../../packages/contracts/src/index.mjs';
import * as dashboardBrand from '../../apps/dashboard/public/assets/lib/brand.js';
import { loadConfig } from '../../packages/config/src/index.mjs';

const root = path.resolve('.');
const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'plan'].includes(e.name) || /^phase-\d/.test(e.name)) continue; // the plan and earlier phase notes are history
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (/\.(mjs|js|html|css|md|json|prisma|yml|yaml|example)$/.test(e.name) || e.name === '.env.example') out.push(p);
  }
  return out;
};

test('the product is called EZ Calling AI everywhere a person can see it, and the dashboard and server agree', () => {
  assert.equal(PRODUCT_NAME, 'EZ Calling AI');
  assert.equal(dashboardBrand.PRODUCT_NAME, PRODUCT_NAME, 'apps/dashboard/public/assets/lib/brand.js must match packages/contracts/src/brand.mjs');
  assert.equal(dashboardBrand.PRODUCT_TAGLINE, PRODUCT_TAGLINE);
  assert.equal(loadConfig({}).auth.mfaIssuer, PRODUCT_NAME, 'authenticator apps list the product under its new name');
});

test('no file outside the plan and earlier phase notes still uses the old name', () => {
  const offenders = [];
  for (const file of [...walk(root), path.join(root, '.env.example')]) {
    if (!fs.existsSync(file) || /brand\.test\.mjs$|security\.test\.mjs$|CHANGELOG/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (/Voice Automation Platform|Voice Automation(?!\s+(areas|Platform))|VOICE AUTOMATION/.test(text)) offenders.push(path.relative(root, file));
  }
  assert.deepEqual(offenders, []);
});

test('the static pages and the sign-in screen carry the new name', () => {
  for (const [file, expected] of [['index.html', 'EZ Calling AI'], ['developers.html', 'Developer portal - EZ Calling AI'], ['status.html', 'Platform status - EZ Calling AI']]) {
    assert.ok(fs.readFileSync(path.join(root, 'apps/dashboard/public', file), 'utf8').includes(`<title>${expected}</title>`), file);
  }
  assert.ok(fs.readFileSync(path.join(root, 'apps/dashboard/public/status.html'), 'utf8').includes('<span>EZ Calling AI</span>'));
  const openapi = JSON.parse(fs.readFileSync(path.join(root, 'docs/openapi.json'), 'utf8'));
  assert.equal(openapi.info.title, 'EZ Calling AI API');
});
