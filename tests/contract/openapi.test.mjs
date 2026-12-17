import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildOpenApi } from '../../scripts/generate-openapi.mjs';

test('docs/openapi.json is up to date with the route table (run npm run openapi to refresh)', async () => {
  const generated = await buildOpenApi();
  const onDisk = JSON.parse(fs.readFileSync('docs/openapi.json', 'utf8'));
  assert.deepEqual(onDisk, generated);
});

test('the OpenAPI document is structurally sound and documents security and permissions', async () => {
  const doc = await buildOpenApi();
  assert.equal(doc.openapi, '3.1.0');
  const ops = Object.values(doc.paths).flatMap((p) => Object.values(p));
  assert.ok(ops.length >= 30);
  const ids = ops.map((o) => o.operationId);
  assert.equal(new Set(ids).size, ids.length, 'operationIds must be unique');
  for (const op of ops) assert.ok(op.summary && op.tags.length);
  const members = doc.paths['/api/v1/businesses/{businessId}/members'].post;
  assert.equal(members['x-required-permission'], 'members.manage');
  assert.deepEqual(members['x-roles'].sort(), ['business_admin', 'business_owner']);
  assert.ok(members.security.some((s) => s.csrfToken));
  assert.deepEqual(doc.paths['/api/v1/auth/login'].post.security, []);
  assert.equal(doc.paths['/api/v1/auth/login'].post.requestBody.content['application/json'].schema.additionalProperties, false);
});
