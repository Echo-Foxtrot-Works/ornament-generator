# Ornament Generator: working notes for agents

Browser studio for laser-cut layered ornaments, published as an Atomm creative tool. Ornament types are modules; golf holes are the first. Read [docs/architecture.md](docs/architecture.md) first: it states the one flow, the coordinate conventions and what is still a placeholder.

The sibling project TopoStack (`../topostack`) is the reference for stack, Atomm integration and SVG conventions. Copy its patterns before inventing new ones.

## Commands

```bash
npm run dev          # the generator on http://localhost:5283
npm run dev:api      # the course API Worker on http://localhost:8797 (the generator proxies /v1 to it)
npm run typecheck    # every workspace (svelte-check for the generator)
npm run lint         # eslint, zero warnings allowed; enforces the import rules below
npm test             # unit tests for every package and the Worker, plus the script tests (npm run test:scripts)
npm run build        # the public site, into apps/generator/dist
npm run build:atomm  # the Atomm package (loads the platform SDK)
npm run verify:atomm # checks that build against the platform's packaging rules
npm run package:atomm  # build, verify and zip for upload, with a .sha256 beside it; needs VITE_COURSE_API_URL=https://ornaments.echofoxtrot.works
npm run deploy       # build the public site and deploy it with the API to ornaments.echofoxtrot.works. Outward-facing: ask first
```

A push to `main` deploys by itself: CI verifies, deploys to Cloudflare, smoke-tests the live site and packages the Atomm build (`.github/workflows/ci.yml`; see `workers/course-api/README.md`). So merging to `main` is outward-facing too. `npm run deploy` is for when CI cannot.

## Where a change goes

| Change | Place |
| --- | --- |
| The module contract, parameter schema, registry | `packages/core/src/module/` |
| Polygon booleans, offsets, shapes | `packages/core/src/geometry/`; nothing else imports `clipper-lib` |
| Frame shapes, hanger, how layers stack and join, placement outlines | `packages/core/src/ornament/` |
| The box a set is kept in: its size, finger joints, lid | `packages/core/src/box/`. What is drawn on the lid is the module's (`lid` in the contract; golf's is `compose/lid.ts`) |
| SVG output, kerf, sheets, the export package | `packages/core/src/export/` |
| The illustrated guide in a download: its layout and pictures | `packages/core/src/export/guide.ts`. Its sentences are the studio's, under `guide.` in the message files; how they reach it is `apps/generator/src/lib/studio/guide.ts` |
| How pieces are packed onto sheets: the planner, the bounding-box packer, the check every layout must pass | `packages/core/src/export/sheet-nest/`; read `docs/nesting.md` first |
| The nesting engine (sparrow, as WebAssembly) | `packages/nest-wasm/` is TopoStack's, copied as it is: change it there and copy it again |
| Running a nesting search, and what the studio keeps of it | `apps/generator/src/lib/studio/nest.worker.ts`, `sheet-nesting.svelte.ts` |
| Captions: the typeface, measuring, outlining | `packages/core/src/text/`. Exports never contain live `<text>`; a test enforces it |
| The studio's words, language detection | `apps/generator/src/lib/i18n/` |
| A module's words in other languages | the module's `src/locales/`, keyed by the English text |
| The saved-project shape | `packages/core/src/project/` |
| Anything golf: hole model, data sources, composition | `packages/module-golf/src/` |
| A new ornament type | a new `packages/module-<name>/`, then one entry in `apps/generator/src/lib/modules.ts` |
| Studio state and what derives from it | `apps/generator/src/lib/studio/studio.svelte.ts` |
| A studio panel, preview or palette | `apps/generator/src/lib/studio/` |
| How the studio reaches the network | `apps/generator/src/lib/studio/io.ts`, the only `fetch` in the app |
| Course search, fetching, caching, CORS | `workers/course-api/src/handler.ts`; it passes map data through, the golf module interprets it |
| The platform export hook and what each export intent receives | `apps/generator/src/lib/atomm/atomm-bridge.ts`, `export.ts` |
| Platform styling | `apps/generator/src/lib/atomm/atomm-design.css` is Atomm's stylesheet, vendored: re-sync it, do not edit it. Our rules go in `lib/studio/studio.css`, using its tokens |
| The 3D preview | `apps/generator/src/lib/studio/scene3d.ts`, the only file that imports three.js |
| What Atomm requires and where we stand | `atomm/review-readiness.md`; update it when a requirement is met or checked |

## Rules

Enforced: `npm run lint` or `npm test` fails if you break one.

- Import workspace packages by name (`@ornaments/core`, `@ornaments/module-golf`), never by path into another package's `src/`. (lint)
- Packages are pure: no Svelte, three.js, SvelteKit or platform imports, and no `window`, `document`, `fetch`, storage or sockets. A module reaches the network only through the `DataIO` passed to `resolve`. (lint)
- Core never imports a module. Modules import core. The app imports both. (lint)
- Only `packages/core/src/geometry/` imports `clipper-lib`; only `scene3d.ts` imports three.js; only `lib/studio/io.ts` calls `fetch`. (lint)
- Only `lib/studio/nest.worker.ts` imports `@ornaments/nest-wasm`, so the engine is never in the page's own bundle. (lint)
- Inside the generator, import across folders as `#lib/<folder>/<file>.ts`, never with `../`. (lint)
- Colours in the studio's own styles come only through `--color-*` tokens. (`scripts/studio-style.test.mjs`)
- A new or changed string needs all 17 other language files updated in the same change. (catalogue tests)
- Exports never contain live `<text>`. (core test)
- Tests cannot reach the network: `vitest.setup.mjs` replaces `fetch` with one that fails. The Worker's tests pass the network in as an argument; the golf parser's tests use a made-up course.

Conventions: nothing checks these, so you must.

- `ProjectConfigV1` is versioned: an incompatible change needs a new version and a migration, never a silent reinterpretation.
- A module's `id` is permanent once released; saved projects refer to it.
- The studio's markup follows Atomm's layout-3 template and design.md (control heights 24/28/32/40, radii 4/6/8/12). Read both before changing the layout.
- No user-visible string is written in a component. The studio's go in `apps/generator/src/lib/i18n/messages/en.json` and are read with `t()`; a module's stay in English in the module, are listed in its `locales/en.json`, and are shown with `tm()`. Open `?locale=qps-ploc` to see anything that escaped.
- Tests sit beside the code they cover.
- The Cloudflare account id stays out of the repo: it lives in the untracked `workers/course-api/.env`.

CI (`.github/workflows/ci.yml`) runs lint, typecheck, tests and both builds on every push.

## Verifying a change

Typecheck, lint and the affected package's tests. For anything the app renders, also `npm run build`. State what you ran and what you did not.
