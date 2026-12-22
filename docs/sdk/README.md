# Public API SDKs

Plan section 20, Phase 8: "public API SDKs". Folders `sdks/node`, `sdks/python`, `sdks/php`.

**Preview release. The SDKs are tested here against the platform with a sandbox key; they have not been published to a package registry and have not been run against a live website.** Preview release. The SDKs are not published to npm, PyPI or Packagist; they are installed from the project folder. Package names are placeholders until the owner chooses them (D8-60).

| Language | Package | Version | Needs | Install |
|---|---|---|---|---|
| Node.js | `@ez-calling-ai/sdk` | 0.1.0 | Node.js 18 or later | `npm install ./sdks/node` |
| Python | `ez-calling-ai` | 0.1.0 | Python 3.9 or later | `pip install ./sdks/python` |
| PHP | `ez-calling-ai/sdk` | 0.1.0 | PHP 8.0 or later with the curl and json extensions | `composer require ez-calling-ai/sdk (from the sdks/php folder)` |

## What they wrap

The integration API only: send an event, create, update, cancel and read an order, check the connection, and verify webhook signatures. Workspace administration (members, billing, workflows, languages, marketplace) is not part of the SDKs; use the dashboard or the REST routes in `docs/openapi.json`.

| Method | Route |
|---|---|
| events send | POST /api/v1/events |
| orders create, update, cancel, get | POST /api/v1/orders, PATCH /api/v1/orders/:id, POST /api/v1/orders/:id/cancel, GET /api/v1/orders/:id |
| integrations health | GET /api/v1/integrations/health |

## What every SDK does

- Bearer API key authentication; the test or live environment follows the key
- Idempotency key on every write, created once and reused by every retry
- Automatic retry with backoff for rate limits, server errors and dropped connections, honouring Retry-After
- Optional signing of requests with the website signing secret
- Typed errors with the status, the error code, field details and the correlation id
- Webhook verification: raw body, timestamp tolerance, several signatures while a secret is rotated
- No third-party dependencies

Customer language in an order accepts `bn`, `en`, `syl`, `ctg`, `rkt`.

## Rules of use

- An SDK version follows its own numbering. Every release says which API version it targets (v1).
- A new minor version only adds. A breaking change of an SDK is a new major version, and the previous major version keeps working with the API for as long as the API version policy promises.
- The SDKs never retry a request that the platform refused for a reason a retry cannot fix (validation, authentication, permission, conflict).
- The base URL of your deployment has no default. Give it (option or `EZ_CALLING_BASE_URL`).
- The API key chooses the environment: a test key talks to test, a live key to live.
- Webhooks: pass the **raw** request body to the verifier. A parsed and re-serialised body does not verify. Keep the previous secret in the list while a secret is being rotated.
- Retries are safe because every write carries one idempotency key, created once. An order sent twice with the same key is one order.

## Retry behaviour

| Answer | Retried | Wait |
|---|---|---|
| 429, 500, 502, 503, 504 | Yes, up to 3 times | Retry-After when given (up to 60 s), else 0.5 s doubling to 8 s with jitter |
| Dropped connection, timeout | Yes, up to 3 times | As above |
| 400, 401, 402, 403, 404, 409, 422 | No | Raised at once as a typed error |

## Tests

| File | What it proves |
|---|---|
| `tests/integration/sdk-node.test.mjs` (12) | The Node SDK against the real API: orders, events, repeated writes, typed errors, signed requests, an order id with a slash, retries with one key and a fresh signature, Retry-After, giving up, no retry of final errors, dropped connection and timeout, webhook signatures both ways with the platform |
| `tests/integration/sdk-python-php.test.mjs` (5) | The Python SDK run as a separate process against the real API (orders, signing, retries, webhooks); versions and contract of all three SDKs; the PHP files complete and syntax checked where PHP exists |

## Not done

- **The PHP SDK has not been run**: there was no PHP interpreter here. It follows the same contract and the files are checked for structure, but its behaviour is unproven. Run your own checks.
- No registry publishing, no generated reference documentation, no async client for Python, no TypeScript source (the Node SDK ships type declarations).
- The SDKs have not been used against a live website.
