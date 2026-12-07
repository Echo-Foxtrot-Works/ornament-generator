# Architecture

A browser studio that turns data into laser-cut, layered ornaments. Ornament types are **modules**; golf course holes are the first. The app also ships as an Atomm creative tool.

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

## The layers

| Layer | What it is | Module content |
| --- | --- | --- |
| `back` | Solid plate everything is glued to | Engraving, title and caption text |
| `frame` | Ring with the hanger | Regions with `attach: "frame"` join the ring, so the plate is one piece. Regions with `attach: "glue"` are loose inlays inside the window, glued to the back |
| `accent` | Small raised pieces | Every region is a loose piece glued on top of the frame layer |

`planOrnament` (`packages/core/src/ornament/stack.ts`) turns a design into pieces, and these are the rules it applies:

- Artwork is clipped to the body; inlays to the window.
- Anything narrower than `MIN_FEATURE_MM` (1.5 mm) is removed, and so is a hole too small to cut. A region that leaves nothing is reported as `empty-region`. A narrow slit open to an edge is not caught.
- A region with `attach: "paint"` cuts nothing: it is an area of the pieces of its layer to colour by hand. Its outline is scored there and the area kept in `piece.paints` for the previews. What it leaves on a piece under 0.05 mm², where it only brushes the piece next door, is not marked.
- A glued region with `overhang` is not trimmed to the body or the window.
- The frame plate is the ring plus bridged regions, minus a pocket for each inlay. Only the largest connected part is kept; the rest is reported as `detached`.
- Where loose regions on one layer overlap, the later one in the module's list keeps the area.
- Each loose piece's outline is scored on whatever it is glued to: inlays on the back plate, accents on the frame plate and inlays.
- An accent with less than half its area resting on the frame layer is reported as `unsupported`. It is still cut.

### Stacked as plates

A design may instead set `stack: "plates"`. Every layer is then a plate of the whole body, and the artwork is cut into them from the top, so each shows the one below:

| Plate | Layer | What a module does with it |
| --- | --- | --- |
| Crown | `crown` | Loose pieces glued on the rim plate, such as cut-out lettering. Each is scored on the rim where it goes |
| Rim | `rim` | Exists only if a region opens it or joins it. What is left is a border and whatever else the module kept, such as a panel for words. A region joined to it (`attach: "frame"`) is not trimmed to the body: a banner may hang over the edge. It is the only plate that can be larger than the body |
| Top | `accent` | `attach: "open"` regions are holes in it. Glued regions on this layer are pieces set into those holes, resting on the plate below |
| Middle | `frame` | `open` regions are holes through to the back. `glue` regions are inlays in pockets, as on a ring |
| Back | `back` | Solid. Engraving shows where the plates above are open |

Openings are clipped to the window, so no cut reaches the ring and each plate stays one piece with the hanger on it. `plates` on the design names the palette key each plate wears, and a caption with `at` goes where the module says, on the plate of its layer or, with `on`, on a region's piece. `planOrnament` thins every region's points first (`simplifyPolygons`, 0.02 mm): shapes built from many offsets otherwise make every later step slow.

Text never leaves core as text. `planOrnament` sets each caption in Lora (`packages/core/src/text/`, glyph outlines baked into the package) and fits it to the material it will be seen on: the piece itself, or for the back plate the part of it inside the window, since the frame covers the rest. A line that would still be cut by an edge is shrunk further; if it cannot be made to fit, what is left is engraved and a `text-clipped` warning says so. The letters are added to the piece's `fills`. An exported file therefore needs no font where it is opened. `piece.texts` records what the letters say and where.

Kerf is not part of the plan. `ornamentSvg` applies it at export: outer edges move out by half the kerf and holes move in, so an inlay and its pocket fit. Within each piece the file lists engraving first, then holes, then the outer edge, so nothing is cut free before the work inside it is done. Every shape sits directly in its piece's one root group, as Atomm's grouping spec prefers. The paths of one `fill` engraving are read together by the even-odd rule, so a ring is a ring.

## The box

A set is kept in a box cut from the same sheets (`packages/core/src/box/box.ts`). Core builds it and knows nothing about what is in it beyond its size; a module may draw on the lid.

```
planned set ──▶ boxContents ──▶ boxLayout ──▶ module.lid(data, params, layout.art) ──▶ planBox ──▶ BoxPlan
```

- **`boxContents`** measures the planned ornaments themselves, hanger and overhanging plaque included, and how many layers thick one is.
- **`boxLayout`** decides the sizes before any piece is drawn. Ornaments lie flat in stacks, side by side in one row; a stack taller than 100 mm is split, so 18 ornaments of three 3 mm layers are two stacks of nine. It also says how large the area of the lid is that a module may draw on.
- **`planBox`** draws the pieces. Base and four walls meet in finger joints; a divider stands between two stacks, held by a tab through the base and one through each long wall. A test samples the whole shell and checks that every point of it belongs to exactly one piece. Kerf is left to the export, as for ornaments, which is what makes the joints tight.
- **The lid** lifts off and is three layers: a lip that drops inside the walls, a plate that carries the artwork, and a rim glued on it like a picture frame, with the set's name engraved along its foot. A scored line runs just inside the rim.

A box piece is a `PlanPiece` with a `pose` saying where it stands in the assembled box, so the previews, `pieceGroup` and the sheets treat it like any other piece. It joins the set's material sheets with each panel packed on its own (`SheetEntry.separate`), and has files of its own under `box/`.

`LidArtwork` is what a module returns from the optional `lid`: areas to colour by hand, engravings, and the palette keys the box should wear, so it is cut from the ornaments' stock. Core trims all of it to the area. A module without `lid` gets the name and the line.

### The course on the lid

`composeCourseLid` (`packages/module-golf/src/compose/lid.ts`) draws the whole course as a course guide does, in engraving alone: nothing on the box is dyed or coloured. A fairway is a scored outline, a green a solid engraved dot, water an outline ruled across with level lines, a bunker large enough to show a small outline, and none touches another. Each tee is a dot with the hole's number beside it, and the line of play runs from the tee to where the fairway starts. A green is drawn at least 1.5 mm in radius, since at this scale it would be a speck. A par 4 or 5 with no fairway on the map, which is common, is given a band 28 m wide along the middle of its line, so it has a shape like its neighbours; a par 3 stays a line and a green.

A course about as wide as it is long leaves the ends of a long lid bare, and its scorecard goes there: hole, par and (with Show yardage on, and a length known for every hole) yards, the first half of the holes at the left and the rest at the right, each over a total. It is added only when the map beside it is still at least nine tenths the size it would be alone, so a course that fills the lid keeps the lid. The card's words (Hole, Par, Out, In) are artwork and stay English. The module returns no `paints`; core still takes them, for a module that wants them.

A mapped course is drawn where it lies, north at the top, or turned a quarter when that draws it at least a quarter larger. An invented course has no ground to lie on: each of its holes is on a plane of its own (`CourseModel.separate`). `routedHoles` lays them side by side, played out and back in turn so each tee stands by the green before it, in one to three rows, and the arrangement that draws largest on the lid is used.

The whole box is plain wood, undyed: every piece wears `frame`, the stock the fairway pieces are cut from, so it shares their sheets. The rim reads against the lid by its height and its edge, not by colour.

## How a golf hole becomes an ornament

`packages/module-golf/src/compose/` does this in two steps.

`fitHole` stands the hole upright (tee at the bottom, green at the top), scales it into a box, and enlarges features that would be too small to cut. At true scale the green of a 500 m hole is a 3 mm dot, so greens, bunkers, water and tees have minimum sizes, and hazards are nudged outward so an enlarged green does not swallow them.

`composeLayeredHole` (`layered.ts`) is what the module uses. It is built up, three levels on an ordinary ring frame, so every ornament of a set has the same outline and hangs the same way:

| Piece | Layer | Palette key | What it is |
| --- | --- | --- | --- |
| Back plate | back | `rough` | The whole body, dyed green, with trees engraved where it shows. Under the panel, where the frame plate covers it, the hole's number is engraved small (`mark-back`) |
| Frame plate | frame, joined | `rim` | The ring and a panel across the foot, dyed red. Under the plaque it follows the plaque's shape, so all of the plaque has something to lie on. The hole's number is engraved on it under the plaque (`mark-frame`), in the same place as on the back plate: a set is cut by material, and the number is what says which ring belongs to which back |
| Hole | frame, glued | `frame` | One piece of bare wood inside the ring: tee, fairway and green joined along the line of play, widened to take in every hazard |
| Green, tee, bunkers, water, the join from tee to fairway | frame, `paint` | `green`, `tee`, `sand`, `water`, `rough` | Not pieces. Outlines scored on the hole piece, to be coloured in with alcohol markers; the scored line stops the ink running. Small glued parts were hard to handle |
| Plaque | accent, `overhang` | `lettering` | One piece of bare wood in the shape of "Hole 7", lying across the panel and out past the edge. Its face is a `fill` engraving of everything but the letters, with a scored line round each letter to clean its edge. Nothing is cut out of it |

On a disc or a bauble (a round window) the plaque sits at the foot, its lower edge level with the bottom of the window, where the circle is far narrower than the words, so its corners hang over the edge. The course name, par and yards then follow the top of the ring under the hanger, letter by letter, as a `fill` engraving on the frame plate: the planner sets type only in straight lines. The line is shrunk to the arc it may use, 1.1 radians each way. On other shapes the plaque sits over a straight engraved line, placed where the window is still half its width, and usually stays inside the body.

No two areas to be coloured touch or cross, since a patch inside two outlines has no colour of its own. Hazards keep 0.6 mm off the green and the tee; where sand and water meet, which happens once small bunkers are drawn larger than life, the bunker keeps its shape and the water is drawn round it at the same distance. A test checks every pair on several seeded courses.

Trees are invented only when the map says nothing about them. Where it has the course's woods, trees are scattered inside them and one stands at each single mapped tree; a hole on open ground gets none. Cart paths are scored on the back plate in dashes (`paths`), and trees keep off them.

Where the map has a hole's mown rough, its edge is scored on the back plate (the `rough` engraving) and the trees stand outside it. The rough takes no part in fitting the hole and is widened by as much as the fairway is, so the band between the two keeps its true width; the line stops where the rough runs out of the window. The lid does not draw it.

Tee, fairway and green are one piece, joined along the line of play where the map has rough between them. That join is marked as an area of its own (`carry`, material `rough`) to be coloured as rough, so the fairway keeps its mapped outline; a patch under 1.5 mm² is left as fairway.

The hole is fitted to the room above the plaque and drawn smaller, in steps, until all of it lies inside the ring with rough to spare; a second green mapped beyond the first can still fall under a round or pointed rim and is then left out. The "Dyed wood" palette previews this as a red rim, green rough, bare-wood fairway and plaque, and marker colours: yellow sand, blue water, green greens, red tees.

`composeHole` (`hole.ts`) is the earlier, built-up composition: a caption band and the fairway bridged to the ring by a spine, hazards inlaid, green and tee raised, trees on the back. The module no longer calls it; it and its tests remain, and a test still builds every hole of several seeded courses with it on the four classic shapes.

### Real courses

`source/osm.ts` builds the same `HoleModel` from OpenStreetMap. A hole there is a line from tee to green (`golf=hole`, with `ref` and `par`); the tee, fairway, green and hazards are separate areas with no link to their hole. The parser's rules:

- The order the server lists things in never matters: everything is sorted by position first.
- A hole line drawn green to tee is turned round, judged by where the tees and greens are.
- Each hole gets one green, the one nearest the end of its line. A green or fairway that two holes plainly share (common on links courses) goes to both; a shared fairway is trimmed to a band along each hole's own line, because the whole field would dwarf the hole.
- A fairway is matched by its outline, not its centre, so a dogleg mapped as a straight line keeps its curved fairway.
- An outline mapped as a multipolygon in several ways is joined into rings.
- A tee belongs to the hole whose line starts within 60 m of it. One further up, a forward tee, belongs to the hole whose line it stands within 25 m of, in that line's first half; the next hole's tees stand by the green, at the other end.
- Cart paths (`golf=cartpath`) are cut to the stretch within 45 m of each hole's line.
- Woods (`natural=wood` or `landuse=forest`, as ways) and single trees (`natural=tree`) are not golf features; the course API fetches them with the course. A course has its trees mapped when it has a wood, or five single trees a hole. Each hole then gets the woods and trees within 300 m of its line, possibly none: `woods` set and empty means open ground. With nothing mapped, or an answer cached before the API fetched them, `woods` is unset and the trees are invented as before.
- Mown rough (`golf=rough`) goes to a hole the way a fairway does, cut to a band 60 m either side of the hole's line: some courses map all their rough as one area. It is optional in `HoleModel`; an invented course has none.
- A club with repeated hole numbers (27 or 36 holes in loops) is numbered loop by loop. More than 36 holes are cut to the first 36, and `CourseModel.notice` says so; the studio shows it.
- Past eighteen, only whole nines count. A nineteenth hole on the map is a bye or practice hole, not part of the round, so 19 to 26 holes are read as 18 and 28 to 35 as 27, with the same notice. Courses of fewer than 18 keep every hole: twelve-hole courses exist.
- A hole with no green mapped gets a stand-in.
- A course with no `golf=hole` lines at all is built from its tees and greens instead (`inferHoles`), since many courses map those and never the lines. Tees whose outlines lie within 40 m are one hole's, unless tagged with different numbers; a tee over 1200 m² is a driving range's and is left out. Each green is then paired with one hole's tees:
  1. by a shared `ref` (a `golf=pin` on the green gives its `ref` before the green's own). Every tee and fairway with that `ref` is the hole's. Where most greens are numbered, one that is not is a practice green; where most fairways are, one that is not shapes no line.
  2. by the fairway that lies between them, the biggest fairway choosing first, and tees and a green a full hole apart before a pair a pitch apart: the scrap of fairway before a green lies just as well between it and the next hole's tee.
  3. for what is left, the nearest tees and green at least 60 m apart, which is a guess. On a course that maps fairways it is kept to par-three length (270 m).

  A fairway pairs with the tees nearest it, which are the forward ones, and a long row of tees is several groups. So after step 2 and again after step 3, tees left without a green join the hole they stand behind (within 100 m of its back tee, in line with it) or on (within 40 m of the first half of its line), tee by tee back along the row. Without this, holes come out 100 to 180 yards short and a stray forward tee makes a hole of the practice green.

  The hole's line runs from its back tee through the middle of each fairway to the middle of the green, skipping a fairway that would send it on a detour, and par comes from its length. Tees and greens that find no partner are left out, so a course that maps only some of its tees or greens yields only those holes. These rules were tuned on three real courses (one numbered, two not) and checked against Flying Horse North, which has hole lines: with those taken out, all 18 holes come back with the right number, the right fairway and their length within 16 yards. `packages/module-golf/src/infer-check.test.ts` repeats that comparison for any course with hole lines (it runs only when `SET_DIR` is set, and reads a saved file, not the network). The last pairing step is still the weak one.
- Such a course is numbered from the `ref`s where it has them. Holes without one take the free numbers in the order the course is walked: after each green, the nearest tee not yet played, starting from `golf=clubhouse` where it is mapped and otherwise from the tee farthest from every other hole's green. That order is then mended: any run of holes moves to wherever in the round it shortens the walking (ending back at the clubhouse), since taking the nearest tee every time strands the holes it passed over. `CourseModel.notice` then says the numbers were worked out and may not match the scorecard. Flags and a clubhouse mapped as points arrive only from Overpass; the fallback source hands on ways and relations.
- A course with neither hole lines nor both tees and greens cannot be built, and the parser says so; many courses are mapped only as an outline.
- The reverse also happens: holes mapped and no outline. The course API finds such a course by the place that carries its name and hands over the run of holes around one of them (`hole/<id>`); the parser reads it like any other.

The data arrives through the course API (`workers/course-api`, see its README): Nominatim for search; for layout Overpass, with OpenStreetMap's own API as the fallback, and a shared store so each course is fetched once. Whatever the source, it hands on elements in Overpass's shape, so the parser can change without flushing a cache.

## Coordinates

- **Ornament space** (core, module output): millimetres at physical size, origin at the centre of the artwork area, +x right, +y down. Same as SVG, so export never flips.
- **Module space** is the module's own business. Golf uses metres on a local plane, +x east, +y north (`HoleModel`); `compose` is the one place that converts.

## Packages

| Path | Role |
| --- | --- |
| `packages/core/src/module/` | The `OrnamentModule` contract, parameter schema helpers, the registry |
| `packages/core/src/geometry/` | Polygon booleans, offsets and line clipping (Clipper, on a 0.1 µm grid); basic shapes and measures |
| `packages/core/src/box/` | `boxContents`, `boxLayout` and `planBox`: the box a set is kept in (see The box) |
| `packages/core/src/ornament/` | `buildFrame` (body, hanger, ring, window per shape: disc, bauble, hexagon, shield, and the arch, a round-topped tablet; the disc is the default) and `planOrnament` (design to pieces) |
| `packages/core/src/text/` | `outlineText` and `textWidth`: captions as letter outlines, from baked Lora glyph data (OFL; see `lora/README.md`) |
| `packages/core/src/project/` | `ProjectConfigV1`: the versioned saved-project shape |
| `packages/core/src/export/` | `ornamentSvg` (one ornament's pieces in a row), `materialSheets` (a set sorted onto stock by material), `exportPackage` (the files of a full-set download), SVG primitives, Atomm's processing colours |
| `packages/core/src/export/sheet-nest/` | Sheet nesting: `planSheets` (fills sheets with a strip packer it is handed), the bounding-box packer, and `verifySheets` (see [nesting.md](nesting.md)) |
| `packages/nest-wasm/` | The strip packer: sparrow and jagua-rs as WebAssembly, with a TypeScript wrapper. Only the studio's nest worker imports it |
| `packages/module-golf/src/source/` | Where holes come from: `procedural.ts` draws a course from a seed, `osm.ts` reads a real one |
| `packages/module-golf/src/compose/` | `fitHole`, `composeCutInHole` and the unused `composeHole` (see above); `composeCourseLid`, the course on the lid of the box |
| `workers/course-api/` | Cloudflare Worker: course search and layout, cached |
| `apps/generator/src/lib/modules.ts` | The registry of modules this build ships |
| `apps/generator/src/lib/studio/` | The studio: `studio.svelte.ts` holds the state, `Studio.svelte` the layout, `ParamCards.svelte` the controls built from the module's schema, `OrnamentPreview.svelte` the assembled view, `sheet-nesting.svelte.ts` and `nest.worker.ts` the nesting search |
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
| Lead rail | How the set is chosen: the module's `lookup` parameters (course search), a tile for every ornament of the set, and after them one for the box |
| Canvas | 2D design (the assembled ornament), 3D preview, Export (the file Open in Studio sends: the ornament, the box, or a sheet of the set picked in the Files card). View tabs top-centre, Tips top-end, zoom bottom-start, and nothing else. A loading course shows a progress block with Cancel here |
| Parameters rail | Property cards: the frame, the module's other parameters built from its schema, the sheet size for a full set with the button that nests its sheets, the box (whether to cut one, and what it comes to), the selected ornament's facts, and in the Export view the files, with a choice of which one the canvas shows. A mm / inch toggle (display only) and Reset in the header; export pinned in the footer |

`apps/generator/src/lib/atomm/atomm-design.css` is the platform's stylesheet, scoped under `.atomm-workbench`. It is vendored: re-sync it from the template rather than editing it. The studio's own rules are in `lib/studio/studio.css` and use the platform's tokens.

With the box's tile selected the three views show the box: its lid from above, the box in 3D with the lid lifted, and its cut file. The box is planned from the whole set, so it appears once the last ornament is planned. Whether a box is wanted is saved in the project (`box.include`; a project saved before there was one reads as the default, which is yes).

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
- `lib/atomm/atomm-bridge.ts` registers the `export` hook, waiting for an SDK that loads late. `lib/atomm/export.ts` decides what each intent gets: **Open in Studio** receives what the canvas shows as one SVG, because Studio is one job on one bed: the selected ornament, the box, or the sheet picked in the Export view; **Download** receives the full set, with flat file names.
- All URLs are relative (`paths.relative`): Atomm serves the package from a path it chooses.
- The package must be built with `VITE_COURSE_API_URL` set to the deployed course API's HTTPS origin (`https://ornaments.echofoxtrot.works`), since it cannot call its own host.
- The public build writes `dist/_headers` (`scripts/write-static-headers.mjs`): a Content-Security-Policy that lists the hash of the page's inline script, and the usual security headers. The Atomm build gets none, since Atomm serves it. The Worker refuses to deploy a `dist` without it.
- `npm run verify:atomm` checks a build (SDK script exactly once, no root-relative or local URLs, the export slot); `npm run package:atomm` builds, verifies with the API origin required, and zips.
- Exported SVG follows the [colour spec](https://dev.atomm.com/docs/export/svg-color-spec): a red stroke `#FE0002` is a cut, a blue stroke `#2366FF` a score, a blue fill `#2366FF` an engraving. The colour is on every leaf shape because importers may flatten groups, and no other colour appears: the platform files anything else, black included, under "Other vector" with no process assigned.
- A push to `main` deploys the site and the API through CI, then packages the Atomm build against the live API; `release-atomm.yml` publishes that zip as the GitHub release `atomm-v<version>`, once per version. The steps and the two secrets are in `workers/course-api/README.md`.
- `atomm/review-readiness.md` lists what is met, what blocks submission and what has not been checked.

## Status

In place: the workspace, the module contract and registry, project config, five frame shapes, the stack planner (ring and plates), a box for the set with the module's artwork on its lid, SVG export per ornament and per material sheet, the full-set package, a golf module with invented and real courses, the course API Worker, and the studio in Atomm's layout with 2D, 3D and Export views, Tips, course search and the platform export hook.

### Exporting a set

`materialSheets` sorts every piece of a set onto sheets of the given stock size, one material per sheet, so each colour is stained and cut once. The pieces of one ornament that share a material stay together as a cluster; a cluster of loose pieces carries its ornament's number, scored in seven-segment digits, because bunkers from different holes look alike once cut. A piece larger than the stock gets an enlarged sheet marked `oversized`, and the studio and the README say so.

Clusters are packed by their bounding boxes at once, and by sparrow when the person asks for it (**Nest sheets**, in the Full set card): the search runs in a worker, and what it finds is used for the sheets on screen, in the download and for Open in Studio until the set or the stock changes. An ornament's pieces are placed upright or turned half a turn, so the grain runs one way on all of them; a box's panels may also be turned a quarter. [nesting.md](nesting.md) has the whole of it.

A sheet can be had alone. In the Export view the Files card has a choice of what the canvas shows, the ornament or any sheet of the set, and that is the file Open in Studio sends and the studio's own second button saves: all the red of a set as one job on one stained board.

`exportPackage` returns the files as text (README, the guide, attribution, project, a file per ornament, the sheets, and the box's own sheets under `box/`); the app zips them.

`GUIDE.html` (`export/guide.ts`) is the set as a page to print: what to cut from which colour of material, what to colour by hand, one ornament going together a piece at a time, every ornament as it looks finished, and the box. It is drawn from the same plans as the cut files, each piece written once and placed with `<use>`, and is one file with no script, font or request. Core has none of its words: the caller passes `GuideOptions`, a function that says each sentence (`GuideKey`), the names of pieces and items, and the colours of the pictures. The studio's are in `lib/studio/guide.ts`: the messages under `guide.` in the language in use, the module's words through `tm()`, and the preview palette on screen. Without `guide` in the options the package has the README alone. Open in Studio, with the box on the canvas, sends the box as one file with its panels in rows as wide as the stock.

The build writes `licenses.txt` beside the site (`scripts/write-third-party-licenses.mjs`): the licence text of every package bundled into the studio and of the Lora typeface. The studio links to it under the data credit.

Known gaps in what is built:

- The box has not been cut either. Whether 0.3 mm round the lid's lip is the right play, how the finger joints fit at the kerf given, and whether lines 0.9 mm apart on water read as ruling or burn into one patch, all need a test cut.
- Stacks stand in one row, four at most, so a set of 36 or a thick sheet makes a box wider than most stock; the studio says when a panel does not fit. A panel that fits the stock only when turned a quarter is turned.
- A hole's number on the lid goes behind its tee, or beside it when that spot is taken; on a tightly routed course two can still land close together or on another hole's fairway.
- The box as one file (Open in Studio) is longer than a machine bed; the files under `box/` are the ones sized to the stock.
- Nothing has been cut in this design yet. How the plaque's overhanging corners survive handling, how a large engraved ground looks on the chosen stock, whether marker ink stays inside a scored line, and how the dyes read, all need a test cut.
- The line along the rim is a few millimetres tall at 90 mm and smaller for a long course name; nothing warns when it becomes too small to engrave. It is artwork to the planner, so a character the typeface lacks is dropped from it without the `missing-glyphs` warning.
- The `plates` stack, the `rim` and `crown` layers and `attach: "open"` are in core and tested, but no module uses them now: the golf module went back to building up.
- Planning a hole takes tens of milliseconds, most of it the plaque's lettering.
- The size field is labelled as a width, but for the arch it is the height.
- The preview's other three palettes predate the four-plate design and were only given colours for its new keys.
- A course with no outline is found only if some small mapped place carries its name. Two such courses within 300 m of each other load as one.
- Captions come in one typeface, and it covers Latin scripts only. A character it lacks is left out and reported; a course named in Chinese, Japanese, Korean, Thai, Cyrillic or Greek gets no caption.
- Text sits at a fixed height per role; only its size is fitted to the piece.
- The glyph data adds about 60 KB (gzipped) to the studio's first load. It could be cut to the characters Latin course names use, or loaded after first paint.
- The data credit inside an SVG is a `<desc>` element. Whether Atomm's canvas keeps or drops it on import has not been checked.
- Nothing checks that an inlay pocket leaves the frame plate strong enough, only that it stays in one piece.
- Planning runs on the main thread (about 15 ms a hole). The studio spreads the set strip over ticks; a Web Worker is the real fix.
- The project is saved into the export package but cannot be loaded back yet.
- The translations have not been reviewed by native speakers, and the README inside a download is English only.
- Real holes were checked by building five real courses (Old Course, Pebble Beach, both Torrey Pines courses, Treasure Hills) at five sizes on four shapes, 1760 ornaments, with one frame plate and no warning in any. That is five courses, not a guarantee: the fixture-free test in `compose/hole.test.ts` covers the cases they exposed. A stranded speck of frame under 9 mm² is dropped by the planner without a warning.
- The nesting search is given each cluster's convex hull, so nothing is tucked into a hollow of another piece. A layout is not kept across a reload, and not saved with the project: it is searched again.
- Whether Atomm's frame lets the nesting engine's WebAssembly be compiled has not been tried. Where it does not, the studio says so and the sheets stay packed by bounding boxes.
- Bunkers and water still go to the single nearest hole by their centre; a long lake or a shared hazard has the weakness that greens and fairways no longer have.
- At 90 mm about a third of mapped hazards are not cut (260 pieces from 409 mapped, across five real courses): too small at that scale, or under the green or the spine. Nothing tells the person which.

Not built yet, in order of what blocks an Atomm submission:

1. Listing media, and a test cut.
2. A native-speaker read of the translations, at least for the larger markets.
