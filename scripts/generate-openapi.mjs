#!/usr/bin/env node
// Generates docs/openapi.json from the live route table, so the API contract cannot drift from the code
// (plan section 11.3: OpenAPI documentation). tests/contract/openapi.test.mjs fails when the file is stale.
import fs from 'node:fs';
import { createApp } from '../apps/api/src/app.mjs';
import { loadConfig } from '../packages/config/src/index.mjs';
import { ERROR_CODES, PRODUCT_NAME, ROLE_PERMISSIONS } from '../packages/contracts/src/index.mjs';
import { toJsonSchema } from '../packages/validation/src/index.mjs';
import { VERSION } from '../apps/api/src/common/version.mjs';

export async function buildOpenApi() {
  const app = await createApp(loadConfig({ APP_ENV: 'test' }));
  const paths = {};
  for (const route of app.router.list()) {
    const path = route.fullPath.replace(/:(\w+)/g, '{$1}');
    const params = route.names.map((name) => ({ name, in: 'path', required: true, schema: /Id$/.test(name) ? { type: 'string', format: 'uuid' } : { type: 'string', description: 'Identifier as used by your system' } }));
    const query = route.query ? Object.entries(route.query.shape).map(([name, s]) => ({ name, in: 'query', required: !s.optional, schema: { type: s.kind === 'integer' ? 'integer' : s.kind === 'boolean' ? 'boolean' : 'string' } })) : [];
    const secured = route.auth === 'session';
    const keyed = route.auth === 'apikey';
    const permission = route.permission ?? route.platformPermission;
    (paths[path] ??= {})[route.method.toLowerCase()] = {
      summary: route.summary,
      tags: route.tags,
      operationId: `${route.method.toLowerCase()}_${path.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`,
      ...(secured ? { security: [{ sessionCookie: [] }, ...(['GET', 'HEAD'].includes(route.method) ? [] : [{ csrfToken: [] }])] } : keyed ? { security: [{ apiKey: [] }], 'x-required-scope': route.scope } : { security: [] }),
      ...(keyed && !['GET', 'HEAD'].includes(route.method) ? { 'x-idempotency': 'Send an Idempotency-Key header (letters, digits and . _ : -, up to 128) so a retried request returns the original result.' } : {}),
      ...(permission ? { 'x-required-permission': permission, 'x-roles': Object.entries(ROLE_PERMISSIONS).filter(([, perms]) => perms.includes(permission)).map(([role]) => role) } : {}),
      ...(route.rateLimit === 'auth' ? { 'x-rate-limit': 'authentication bucket' } : {}),
      parameters: [...params, ...query],
      ...(route.body || route.requestSchema ? { requestBody: { required: true, content: { 'application/json': { schema: route.body ? toJsonSchema(route.body) : route.requestSchema } } } } : {}),
      responses: {
        200: { description: 'Success' },
        ...(secured || keyed ? { 401: { $ref: '#/components/responses/Error' }, 403: { $ref: '#/components/responses/Error' } } : {}),
        ...(keyed && route.method !== 'GET' ? { 409: { $ref: '#/components/responses/Error' } } : {}),
        ...(route.body || route.query || route.requestSchema ? { 422: { $ref: '#/components/responses/Error' } } : {}),
        429: { $ref: '#/components/responses/Error' },
      },
    };
  }
  await app.close();
  const sorted = Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b)));
  return {
    openapi: '3.1.0',
    info: {
      title: `${PRODUCT_NAME} API`,
      version: VERSION,
      description: 'Phase 2: authentication, workspaces, members, roles, audit log and operations (Phase 1), plus the integration layer: websites, API keys, signed webhooks, event ingestion, orders, delivery log and health. Routes tagged "Integration API" authenticate with an API key; all others use the dashboard session. Generated from the route table.',
    },
    servers: [{ url: '/' }],
    paths: sorted,
    components: {
      securitySchemes: {
        sessionCookie: { type: 'apiKey', in: 'cookie', name: 'va_session' },
        apiKey: { type: 'http', scheme: 'bearer', description: 'API key issued in the dashboard (vap_test_... or vap_live_...). The key decides the workspace and the environment.' },
        csrfToken: { type: 'apiKey', in: 'header', name: 'x-csrf-token', description: 'Returned by POST /api/v1/auth/login and GET /api/v1/session' },
      },
      responses: { Error: { description: 'Error envelope', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } },
      schemas: {
        Error: {
          type: 'object',
          properties: { error: { type: 'object', required: ['code', 'message', 'correlationId'], properties: { code: { type: 'string', enum: Object.keys(ERROR_CODES) }, message: { type: 'string' }, details: {}, correlationId: { type: 'string' } } } },
        },
      },
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  fs.writeFileSync('docs/openapi.json', `${JSON.stringify(await buildOpenApi(), null, 2)}\n`);
  console.log('docs/openapi.json written');
}
