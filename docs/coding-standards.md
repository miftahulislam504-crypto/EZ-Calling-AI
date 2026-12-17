# Coding Standards

Enforced by `npm run lint` (`scripts/lint.mjs`), `npm run typecheck` (TypeScript `checkJs` over JSDoc types) and `.editorconfig`.

## Language and style

- Node 20 or newer, ES modules (`.mjs`), no runtime dependencies in Phase 1.
- Types are written as JSDoc and checked with `tsc --checkJs`. Prefer small typedefs over `any`.
- Two-space indentation, no tabs, kebab-case file names, no emoji anywhere in the repository.
- All user-facing dashboard text is English. Voice prompts, replies and AI training content are Bangla and live outside UI code.

## Architecture rules (lint errors)

| Rule | Why |
|---|---|
| A module under `apps/api/src/modules/x` must not import another module or the storage layer | Keeps the modular monolith splittable; call other modules through `core.services` |
| Shared packages are imported only through `apps/api/src/common/platform.mjs` | One place to change when packages become real workspace dependencies |
| Packages do not import apps or other packages | Dependencies are passed in |
| The dashboard never imports API code | The browser and the server share only `packages/contracts` |
| `process.env` is read only in `packages/config` and `main.mjs` | One validated configuration object |
| No `console` in API, packages or dashboard | Use the structured logger |
| Dashboard: no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, inline styles, `eval` | Content security policy and XSS prevention; build DOM with `h()` |

## Security habits

- Every business route declares a permission; router registration fails otherwise.
- Request schemas are strict. Never read `business_id` or `role` from a body.
- Write audit entries inside the same `db.transaction` as the change they describe.
- Never log secrets or personal data; the logger redacts by key name and masks phone numbers, but do not rely on it.
- Compare secrets with `safeEqual`; hash tokens before storing them.

## Tests

- Unit tests next to behaviour in `tests/unit`, API flows in `tests/integration`, contracts in `tests/contract`, browser flows in `tests/e2e` (skipped when Playwright is missing).
- Use the manual clock for anything time based; never sleep in tests.
- A bug fix starts with a failing test.
