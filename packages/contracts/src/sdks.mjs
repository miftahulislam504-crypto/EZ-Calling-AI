// The public API SDKs (plan section 20 Phase 8: "public API SDKs"). One entry per language. The SDKs wrap the integration API only: events, orders,
// the health check and webhook signature verification. Dashboard routes (workspaces, billing, workflows) are not part of them.

export const SDK_PREVIEW_NOTE = 'Preview release. The SDKs are tested here against the platform with a sandbox key; they have not been published to a package registry and have not been run against a live website.';

export const SDK_FEATURES = Object.freeze([
  'Bearer API key authentication; the test or live environment follows the key',
  'Idempotency key on every write, created once and reused by every retry',
  'Automatic retry with backoff for rate limits, server errors and dropped connections, honouring Retry-After',
  'Optional signing of requests with the website signing secret',
  'Typed errors with the status, the error code, field details and the correlation id',
  'Webhook verification: raw body, timestamp tolerance, several signatures while a secret is rotated',
  'No third-party dependencies',
]);

export const SDKS = Object.freeze([
  { id: 'node', name: 'Node.js', packageName: '@ez-calling-ai/sdk', version: '0.1.0', requires: 'Node.js 18 or later', folder: 'sdks/node', install: 'npm install ./sdks/node', docs: 'docs/sdk/node.md', tested: true },
  { id: 'python', name: 'Python', packageName: 'ez-calling-ai', version: '0.1.0', requires: 'Python 3.9 or later', folder: 'sdks/python', install: 'pip install ./sdks/python', docs: 'docs/sdk/python.md', tested: true },
  { id: 'php', name: 'PHP', packageName: 'ez-calling-ai/sdk', version: '0.1.0', requires: 'PHP 8.0 or later with the curl and json extensions', folder: 'sdks/php', install: 'composer require ez-calling-ai/sdk (from the sdks/php folder)', docs: 'docs/sdk/php.md', tested: false },
]);

export const SDK_POLICY = Object.freeze([
  'An SDK version follows its own numbering. Every release says which API version it targets (v1).',
  'A new minor version only adds. A breaking change of an SDK is a new major version, and the previous major version keeps working with the API for as long as the API version policy promises.',
  'The SDKs never retry a request that the platform refused for a reason a retry cannot fix (validation, authentication, permission, conflict).',
]);
