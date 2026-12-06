# Architecture

A browser studio that turns data into laser-cut, three-layer ornaments. Ornament types are **modules**; golf course holes are the first. The app also ships as an Atomm creative tool.

## The one flow

```
params ──▶ module.resolve ──▶ data ──▶ module.items ──▶ [item, item, …]
                (async, network)                            │
                                                            ▼
frame config ──▶ core: FrameContext ──▶ module.compose(data, item) ──▶ OrnamentDesign
                                                            │
                                                            ▼
                      core: frame + hanger + clipping + kerf + registration
                                                            │
                                                            ▼
                               core: SVG per piece, set sheets, zip
```

- **A module** says what goes on which layer: regions, engravings and text, in millimetres. It knows its domain (golf) and nothing about frames, kerf or SVG.
- **Core** knows ornaments and nothing about golf: frame shapes, the hanger, how layers stack and join, fabrication limits, export.
- **The app** owns everything with side effects: UI, network, storage, the Atomm SDK.

`resolve` is the only asynchronous step. `items` and `compose` are pure, so changing a setting that needs no new data re-composes immediately, and a full set (18 holes) is `items(data).map(compose)`. A module lists the parameters its data depends on in `resolveKeys`; the studio resolves again only when one of those changes.

A module reaches the network only through the `DataIO` it is handed. A `lookup` parameter (a value picked from search results, such as a real course) is the one place a schema carries a function: its `search` also goes through `DataIO`. If the data's licence needs a credit, the module returns it from `attribution`, and the studio shows it and ships it with every export: as `ATTRIBUTION.txt` in a set, and as a `<desc>` inside every SVG, since a drawing is often passed on alone.

## The three layers

| Layer | What it is | Module content |
| --- | --- | --- |
| `back` | Solid plate everything is glued to | Engraving, title and caption text |
| `frame` | Ring with the hanger | Regions with `attach: "frame"` join the ring, so the plate is one piece. Regions with `attach: "glue"` are loose inlays inside the window, glued to the back |
| `accent` | Small raised pieces | Every region is a loose piece glued on top of the frame layer |

`planOrnament` (`packages/core/src/ornament/stack.ts`) turns a design into pieces, and these are the rules it applies:

- Artwork is clipped to the body; inlays to the window.
- Anything narrower than `MIN_FEATURE_MM` (1.5 mm) is removed, and so is a hole too small to cut. A region that leaves nothing is reported as `empty-region`. A narrow slit open to an edge is not caught.
- The frame plate is the ring plus bridged regions, minus a pocket for each inlay. Only the largest connected part is kept; the rest is reported as `detached`.
- Where loose regions on one layer overlap, the later one in the module's list keeps the area.
- Each loose piece's outline is scored on whatever it is glued to: inlays on the back plate, accents on the frame plate and inlays.
- An accent with less than half its area resting on the frame layer is reported as `unsupported`. It is still cut.

Text never leaves core as text. `planOrnament` sets each caption in Lora (`packages/core/src/text/`, glyph outlines baked into the package) and fits it to the material it will be seen on: the piece itself, or for the back plate the part of it inside the window, since the frame covers the rest. A line that would still be cut by an edge is shrunk further; if it cannot be made to fit, what is left is engraved and a `text-clipped` warning says so. The letters are added to the piece's `fills`. An exported file therefore needs no font where it is opened. `piece.texts` records what the letters say and where.

Kerf is not part of the plan. `ornamentSvg` applies it at export: outer edges move out by half the kerf and holes move in, so an inlay and its pocket fit. Within each piece the file lists engraving first, then holes, then the outer edge, so nothing is cut free before the work inside it is done. Every shape sits directly in its piece's one root group, as Atomm's grouping spec prefers. The paths of one `fill` engraving are read together by the even-odd rule, so a ring is a ring.

## How a golf hole becomes an ornament

`packages/module-golf/src/compose/` does this in two steps.

`fitHole` stands the hole upright (tee at the bottom, green at the top), scales it into the part of the window above the caption band, and enlarges features that would be too small to cut. At true scale the green of a 500 m hole is a 3 mm dot, so greens, bunkers, water and tees have minimum sizes, and hazards are nudged outward so an enlarged green does not swallow them.

`composeHole` then assigns layers:

| Piece | Layer | Why |
| --- | --- | --- |
| Caption band across the bottom of the window | frame, joined | Gives the text a guaranteed place, and the hole something to stand on |
| Fairway, plus a spine from the band through the tee, along the line of play, through the green to the top of the ring | frame, joined | The spine makes the plate one piece whatever shape the fairway is, including a par 3 with no fairway. Real data rarely puts the tee and green on the hole's line, so the spine goes to where they are, and any other part (a second tee, a fairway beside a dogleg, a lobe cut off by a bunker) is tied to it |
| Bunkers and water | frame, inlay | Flush with the fairway. They may bite into the strip but are cut back from the spine, so they can never sever it |
| Green and tee | accent | Raised, each on a margin of grass |
| Trees | back, engraved | Fill the rough that shows through the window, clear of everything glued above |

A test builds every hole of several seeded courses on every frame shape and requires one frame plate, a supported green and no warning that a part came loose or was left out. (Specks of frame under 9 mm² are dropped silently; the test does not see those.) Any new data source must keep that test passing.

### Real courses

`source/osm.ts` builds the same `HoleModel` from OpenStreetMap. A hole there is a line from tee to green (`golf=hole`, with `ref` and `par`); the tee, fairway, green and hazards are separate areas with no link to their hole. The parser's rules:

- The order the server lists things in never matters: everything is sorted by position first.
- A hole line drawn green to tee is turned round, judged by where the tees and greens are.
- Each hole gets one green, the one nearest the end of its line. A green or fairway that two holes plainly share (common on links courses) goes to both; a shared fairway is trimmed to a band along each hole's own line, because the whole field would dwarf the hole.
- A fairway is matched by its outline, not its centre, so a dogleg mapped as a straight line keeps its curved fairway.
- An outline mapped as a multipolygon in several ways is joined into rings.
- A club with repeated hole numbers (27 or 36 holes in loops) is numbered loop by loop. More than 36 holes are cut to the first 36, and `CourseModel.notice` says so; the studio shows it.
- A hole with no green mapped gets a stand-in. A course with no `golf=hole` lines cannot be built, and the parser says so; many courses are mapped only as an outline.

`compose/hole.ts` then makes sure every green lies inside the frame's window (`FrameContext.window`), shifting or shrinking the hole a little on pointed frames.

The data arrives through the course API (`workers/course-api`, see its README): Nominatim for search; for layout Overpass, with OpenStreetMap's own API as the fallback, and a shared store so each course is fetched once. Whatever the source, it hands on elements in Overpass's shape, so the parser can change without flushing a cache.

## Coordinates

- **Ornament space** (core, module output): millimetres at physical size, origin at the centre of the artwork area, +x right, +y down. Same as SVG, so export never flips.
- **Module space** is the module's own business. Golf uses metres on a local plane, +x east, +y north (`HoleModel`); `compose` is the one place that converts.

## Packages

| Path | Role |
| --- | --- |
| `packages/core/src/module/` | The `OrnamentModule` contract, parameter schema helpers, the registry |
| `packages/core/src/geometry/` | Polygon booleans, offsets and line clipping (Clipper, on a 0.1 µm grid); basic shapes and measures |
| `packages/core/src/ornament/` | `buildFrame` (body, hanger, ring, window per shape) and `planOrnament` (design to pieces) |
| `packages/core/src/text/` | `outlineText` and `textWidth`: captions as letter outlines, from baked Lora glyph data (OFL; see `lora/README.md`) |
| `packages/core/src/project/` | `ProjectConfigV1`: the versioned saved-project shape |
| `packages/core/src/export/` | `ornamentSvg` (one ornament's pieces in a row), `materialSheets` (a set sorted onto stock by material), `exportPackage` (the files of a full-set download), SVG primitives, Atomm's processing colours |
| `packages/module-golf/src/source/` | Where holes come from: `procedural.ts` draws a course from a seed, `osm.ts` reads a real one |
| `packages/module-golf/src/compose/` | `fitHole` and `composeHole` (see above) |
| `workers/course-api/` | Cloudflare Worker: course search and layout, cached |
| `apps/generator/src/lib/modules.ts` | The registry of modules this build ships |
| `apps/generator/src/lib/studio/` | The studio: `studio.svelte.ts` holds the state, `Studio.svelte` the layout, `ParamCards.svelte` the controls built from the module's schema, `OrnamentPreview.svelte` the assembled view |
| `apps/generator/src/lib/atomm/` | Atomm platform adapter |

Packages are source-only: their `exports` point at `src/index.ts`, relative imports carry the `.ts` extension, and nothing is built before the app bundles them.

## Adding an ornament type

1. Create `packages/module-<name>/` exporting an `OrnamentModule`.
2. Add it to the array in `apps/generator/src/lib/modules.ts`.

Nothing in core changes, and the settings panel is built from the module's parameter schema. The studio is not there yet, though: `studio.svelte.ts` always opens the first registered module and has no module picker, the preview palettes in `palette.ts` are keyed by golf's material names, and the Tips dialog is written about golf holes. A second module needs those three made module-aware first.

## The studio

The studio is Atomm's layout 3 everywhere, standalone included: one interface to keep, and what is tested locally is what the platform shows.

| Region | Holds |
| --- | --- |
| Lead rail | How the set is chosen: the module's `lookup` parameters (course search) and a tile for every ornament of the set |
| Canvas | 2D design (the assembled ornament), 3D preview, Export (the file Open in Studio sends). View tabs top-centre, Tips top-end, zoom bottom-start, and nothing else. A loading course shows a progress block with Cancel here |
| Parameters rail | Property cards: the frame, the module's other parameters built from its schema, the sheet size for a full set, the selected ornament's facts, and in the Export view the files. A mm / inch toggle (display only) and Reset in the header; export pinned in the footer |

`apps/generator/src/lib/atomm/atomm-design.css` is the platform's stylesheet, scoped under `.atomm-workbench`. It is vendored: re-sync it from the template rather than editing it. The studio's own rules are in `lib/studio/studio.css` and use the platform's tokens.

The 3D preview (`lib/studio/scene3d.ts`) extrudes each piece to the sheet thickness at its layer's height and draws its scoring and engraving, captions included, onto a texture on its top face. three.js loads only when the view is opened. It renders when something changes and has no loop.

## Loading a course

`StudioState` treats the data on screen and the settings as one thing. Choosing a course starts a load; until it lands, export is refused. Cancelling, or a failure, puts the settings the data depends on (and the name a lookup filled in) back to those of the course on screen, so the preview never shows one course under another's name. A failure keeps its message and offers Retry. Requests carry a timeout and an abort signal.

## Languages

Atomm runs a generator in 18 languages (`PLATFORM_LOCALES` in core) and its review rejects one that shows another language's copy in any of them. All 18 are left-to-right.

- **The studio's strings** are in `apps/generator/src/lib/i18n/messages/<locale>.json`, keyed (`"params.reset"`). `t(key, values)` reads them. English is bundled; each other language is fetched only when it is the one in use.
- **A module's strings** stay in English in the module, and the module carries `translations`: locale, then that English text, to its translation (`packages/module-golf/src/locales/`). The studio shows them with `tm(module, text, values)`. This covers the module's name, its parameter labels and options, item names, the text of errors it throws, region names and its attribution.
- **The language** is decided once, before the studio renders: on the platform `atomm.app.getLocale()`; elsewhere `?locale=` in the address, then the browser's. Nothing re-renders on a language change, because the platform reloads the page for one.
- **Not translated, on purpose:** what is engraved on the ornament ("Hole 7 · Par 4 · 385 yds" is artwork, and the caption typeface is Latin only), file names, the names of groups inside exported SVG files, and the README inside a download.
- `?locale=qps-ploc` is a pseudo-language that accents and brackets every message, so plain English on screen is copy that never went through `t()`.
- Tests fail if any language lacks a message, changes a placeholder, or still holds English.

The translations were written by a language model and have not been read by native speakers.

## Atomm

- `VITE_SITE_ENV=atomm` builds the package for the platform. Only that build loads the SDK script (`src/hooks.server.ts`) and leaves the export slot empty for the SDK's button; other builds put their own buttons there.
- `lib/atomm/atomm-bridge.ts` registers the `export` hook, waiting for an SDK that loads late. `lib/atomm/export.ts` decides what each intent gets: **Open in Studio** receives the selected ornament as one SVG, because Studio is one job on one bed; **Download** receives the full set, with flat file names.
- All URLs are relative (`paths.relative`): Atomm serves the package from a path it chooses.
- The package must be built with `VITE_COURSE_API_URL` set to the deployed course API's HTTPS origin (`https://ornaments.echofoxtrot.works`), since it cannot call its own host.
- The public build writes `dist/_headers` (`scripts/write-static-headers.mjs`): a Content-Security-Policy that lists the hash of the page's inline script, and the usual security headers. The Atomm build gets none, since Atomm serves it. The Worker refuses to deploy a `dist` without it.
- `npm run verify:atomm` checks a build (SDK script exactly once, no root-relative or local URLs, the export slot); `npm run package:atomm` builds, verifies with the API origin required, and zips.
- Exported SVG follows the [colour spec](https://dev.atomm.com/docs/export/svg-color-spec): a red stroke `#FE0002` is a cut, a blue stroke `#2366FF` a score, a blue fill `#2366FF` an engraving. The colour is on every leaf shape because importers may flatten groups, and no other colour appears: the platform files anything else, black included, under "Other vector" with no process assigned.
- `atomm/review-readiness.md` lists what is met, what blocks submission and what has not been checked.

## Status

In place: the workspace, the module contract and registry, project config, four frame shapes, the stack planner, SVG export per ornament and per material sheet, the full-set package, a golf module with invented and real courses, the course API Worker, and the studio in Atomm's layout with 2D, 3D and Export views, Tips, course search and the platform export hook.

### Exporting a set

`materialSheets` sorts every piece of a set onto sheets of the given stock size, one material per sheet, so each colour is cut once. The pieces of one ornament that share a material stay together as a cluster; a cluster of loose pieces carries its ornament's number, scored in seven-segment digits, because bunkers from different holes look alike once cut. Packing is by rows, tallest first. A piece larger than the stock gets an enlarged sheet marked `oversized`, and the studio and the README say so.

`exportPackage` returns the files as text (README, attribution, project, a file per ornament, the sheets); the app zips them.

The build writes `licenses.txt` beside the site (`scripts/write-third-party-licenses.mjs`): the licence text of every package bundled into the studio and of the Lora typeface. The studio links to it under the data credit.

Known gaps in what is built:

- Captions come in one typeface, and it covers Latin scripts only. A character it lacks is left out and reported; a course named in Chinese, Japanese, Korean, Thai, Cyrillic or Greek gets no caption.
- Text sits at a fixed height per role; only its size is fitted to the piece.
- The glyph data adds about 60 KB (gzipped) to the studio's first load. It could be cut to the characters Latin course names use, or loaded after first paint.
- The data credit inside an SVG is a `<desc>` element. Whether Atomm's canvas keeps or drops it on import has not been checked.
- Nothing checks that an inlay pocket leaves the frame plate strong enough, only that it stays in one piece.
- Planning runs on the main thread (about 15 ms a hole). The studio spreads the set strip over ticks; a Web Worker is the real fix.
- The project is saved into the export package but cannot be loaded back yet.
- The translations have not been reviewed by native speakers, and the README inside a download is English only.
- Real holes were checked by building five real courses (Old Course, Pebble Beach, both Torrey Pines courses, Treasure Hills) at five sizes on four shapes, 1760 ornaments, with one frame plate and no warning in any. That is five courses, not a guarantee: the fixture-free test in `compose/hole.test.ts` covers the cases they exposed. A stranded speck of frame under 9 mm² is dropped by the planner without a warning.
- Sheet packing is by rows. Round ornaments waste the corners; a nesting solver would fit more per sheet.
- Bunkers and water still go to the single nearest hole by their centre; a long lake or a shared hazard has the weakness that greens and fairways no longer have.
- At 90 mm about a third of mapped hazards are not cut (260 pieces from 409 mapped, across five real courses): too small at that scale, or under the green or the spine. Nothing tells the person which.

Not built yet, in order of what blocks an Atomm submission:

1. Listing media, and a test cut.
2. A native-speaker read of the translations, at least for the larger markets.
