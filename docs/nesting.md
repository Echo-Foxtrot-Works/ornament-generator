# Sheet nesting

A set's pieces are sorted onto sheets by material, so each colour of stock is stained and cut once (`materialSheets`, see [architecture.md](architecture.md)). Nesting is how the pieces of one material are arranged on those sheets. It is TopoStack's nesting (`../topostack/docs/nesting.md`), cut down to what ornaments need: the same engine, the same planner, far fewer settings.

There are two arrangements, and the second replaces the first only when it was asked for and still applies:

| | When | How |
| --- | --- | --- |
| Bounding boxes | Always, at once | A skyline packer places each part's box, largest first (`rectangles.ts`). Never wrong, and close to tight for plates |
| sparrow | After **Nest sheets** | A search in a worker, a few seconds per material. Staggers round ornaments and turns every other one, which the boxes cannot |

## What is placed

The unit is a **cluster**: the pieces of one ornament that share a material, laid in a row, with the ornament's scored number beside them when they are loose pieces (`sheets.ts`). A cluster is one rigid part to the search. A box's panels are a part each.

- **Outline.** The search is given the cluster's convex hull, kerf included. jagua-rs takes one polygon per part and ignores holes, and a disc, a plate or a row of small pieces is near enough convex for the hull to cost little.
- **Turning.** An ornament's parts are placed upright or turned half a turn, never a quarter: the grain then runs the same way on every ornament of a set, which shows on stained plywood. A box's panels may lie either way, so one that fits the stock only when turned a quarter is turned.
- **Too large.** A part that fits the stock in none of its turns takes no part in the search. It is drawn alone on a sheet enlarged to hold it, marked `oversized`.
- **Drawing.** A placed piece is written with its coordinates already turned and moved (`rigid`), never with a `transform`, as everywhere in the exports. Quarter turns are exact.

## The search

`sheetJobs(entries, options)` gives one job per material: its parts, the sheet, and a key. `planSheets(parts, settings, { engine, budgetMs })` runs one job.

1. It emits the bounding-box layout first, so there is a valid plan from the start.
2. It fills one sheet at a time: picks the largest remaining parts up to a share of the sheet's area (85%, then less), and asks the engine to fit them into a strip as tall as the usable sheet, stopping as soon as the strip is no longer than the sheet.
3. With time left it tries to empty the last sheet into the one before, then shortens the last sheet to leave the largest offcut.
4. Every layout the engine returns is checked before it is used (`verifySheets`): each part once, inside the margin, turned only as it may be, and at least the spacing from every other (Clipper offsets, 0.02 mm tolerance). A layout that fails counts as not fitting.

The result never uses more sheets than the bounding boxes do. Searches stop on time, so the same set can come out differently on a faster machine.

## The key

A plan carries `jobKey`: a hash of the material, the sheet size, margin and spacing, and every part's outline and turns. `materialSheets(entries, options, plans)` uses a plan only for the job with that key, and only if it passes `verifySheets` again. So nothing has to notice that the set changed: move a setting and the plan no longer matches, the sheets go back to bounding boxes, and the studio offers to nest again. `Sheet.searched` says which arrangement a sheet was drawn from; `Sheet.method` whether sparrow or the boxes packed it, since sparrow keeps the boxes where it finds nothing tighter.

## In the studio

- **Nest sheets** is in the Full set card. `SheetNesting` (`studio/sheet-nesting.svelte.ts`) starts the worker (`studio/nest.worker.ts`), which searches the materials one after the other and posts every improved plan. Each is a complete layout, so **Stop and keep best** just ends the worker.
- A material gets 250 ms for each part, at least 1.5 s and at most 8 s: about twenty seconds for eighteen holes and a box.
- The plans are used wherever the sheets are: the count in the card, the Export view, the ZIP and Open in Studio. The files under `box/` are the box alone, a job no search was run on, and stay packed by boxes.
- The worker and the `.wasm` are fetched when the first search starts, never with the page.
- **Fallback.** If WebAssembly cannot start (a host frame that forbids compiling it), the worker runs the same planner on the bounding-box packer and the card says so. If the worker cannot start at all, the card says nesting could not run. Either way the sheets are as they were.
- **Security policy.** The public site's `script-src` allows `'wasm-unsafe-eval'` (`scripts/write-static-headers.mjs`): compiling WebAssembly, and still no JavaScript `eval`.
- **Licences.** The build writes the engine's notices into `licenses.txt` from `packages/nest-wasm/THIRD_PARTY_LICENSES.md`, and a download whose sheets sparrow packed credits it in its README.

## Engine

[sparrow](https://github.com/JeroenGar/sparrow) by Jeroen Gardeyn (KU Leuven), built on his collision-detection engine [jagua-rs](https://github.com/JeroenGar/jagua-rs). `packages/nest-wasm` holds both, unmodified, compiled to WebAssembly: the crate and its committed build are TopoStack's, copied as they are (see that package's README). sparrow solves 2D irregular strip packing: fit every part into a strip of fixed height and make it as short as possible. The planner above is what turns that into sheets.

Core does not import the engine. `planSheets` takes any `StripEngine`; the worker hands it sparrow, tests hand it the bounding-box packer or a stand-in, and `packages/nest-wasm/src/plan-sheets.integration.test.ts` runs the real one on a set of discs.

sparrow is MIT-licensed (© 2025 Jeroen Gardeyn, KU Leuven); jagua-rs is MPL-2.0. If you publish work that relies on this, please cite the two papers listed in `packages/nest-wasm/README.md`.

## Not there yet

- A layout is lost on reload and is not saved with the project. TopoStack keeps the last twenty in IndexedDB.
- No settings: margin 3 mm, spacing 2 mm, the turns above, and the time per material are fixed.
- Whether Atomm's frame allows the WebAssembly has not been tried.
- The studio's `SheetNesting` class has no unit test: the app's tests do not compile runes. It was exercised in a browser.
