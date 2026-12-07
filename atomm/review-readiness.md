# Atomm submission: where it stands

Checked against the self-check in Atomm's [design.md](https://dev.atomm.com/design.md) and the [layout-3 template](https://dev.atomm.com/templates/layout-3-generate.skeleton.html), both read on 2026-12-06. Nothing has been submitted.

## Blocking

**A photograph of a real cut ornament.** Atomm's publish form requires one ([docs/publish](https://dev.atomm.com/docs/publish)): a submission without it is refused, and it must be a different image from the cover. Nothing has been cut yet, so this also stands for the test cut the design has never had.

Nothing else is known to break a stated rule. That is weaker than "ready": see "Not yet checked".

A release check on 2026-12-06 ran lint, typecheck, every test, both builds and `npm run package:atomm` (35 files, 394 KB zipped against a 50 MB limit), all clean, and looked at the studio in a browser: the three views for an ornament and for the box, a real course loading through the local API, the pseudo-language, and German at 800 px wide with no sideways scroll. It found and corrected two things a reviewer would see: the page title was "Ornament Generator" in every language, though the listing is for golf alone, and two Tips slides still described the earlier design (inlaid bunkers and water, a glued green and tee). Both are now "Golf Course Ornaments" and the built-up design, in all 18 languages, machine-written like the rest.

A second release check on 2026-12-06, after sheet nesting and hole inference merged (commit 526bf09), ran lint, typecheck, every test and `npm run package:atomm` (37 files, 772 KB zipped), all clean, then ran that package unzipped inside Atomm through local debug. What was exercised there is noted in the rows below and under "Not yet checked".

An audit against design.md on 2026-12-06 found eight rules the studio did not meet. All were then addressed, and each was exercised in a browser at 1360 x 820 unless noted:

| Rule | What was done |
| --- | --- |
| Control heights and widths | Search results are 32 px rows; the caption input is the standard 92 px and scrolls its own text; the palette select is 110 px. The search box uses the template's prompt field, which is taller than a search needs. |
| A computing state with a stage, a number and Cancel | A course load shows the template's progress block over the canvas with elapsed seconds and Cancel. Cancel, and a failed load, put the settings back to the course on screen; a failure offers Retry. |
| Zoom by wheel and pinch, a menu on the readout, tooltips | Wheel zoom and the 50 to 400% menu were exercised. Pinch was not: no touch device. |
| Drag and Shift/Alt stepping on number fields | Keyboard stepping was exercised. Dragging with a real pointer was not. |
| Four canvas overlays and nothing else; unit toggle in the header | Export facts, the file list, the piece summary and the data credit are in rail cards. The header has a mm / inch toggle that changes display only. |
| Alert pattern | Errors red, warnings orange, each with an icon. |
| Tips: no nested scrolling | Removed. Focus stays on a control at every step. |
| The hole list as a listbox | One tab stop, arrow keys, Home and End. Not tried with a screen reader. |

## Met, and how it was checked

| Requirement | How |
| --- | --- |
| One of the five layouts; rails 320 px | Layout 3, built on the template's markup and the platform's stylesheet (`apps/generator/src/lib/atomm/atomm-design.css`, vendored). Looked at in a browser. |
| View tabs top-centre, Tips top-end, zoom bottom-start, export in the rail footer and pinned | Looked at in a browser at 1360 × 820. Between 960 and about 1080 px wide the template's own rules put Tips on top of the last tab (seen inside Atomm with its side panel open); the studio now moves Tips under the tabs there, checked in Japanese at 1012, 1082, 1100 and 1440 px. Zoomed in, the drawing showed through the tabs that were not selected and through a hovered zoom or Tips button, because the template's track and hover fills are translucent tints; over the canvas they now sit on an opaque base. The canvas could also be scrolled out of place once the drawing was larger than it (a focus was enough), taking the tabs and zoom controls with it; it is now clipped and cannot scroll. Both seen and re-checked at 244% zoom. A scripted pass over every visible control in the 2D view and the Tips dialog found heights, radii, type sizes, 24 px targets, labels and cursors all within design.md; the only values off its lists are the template's own (the 33 px card header, the 26 px field inside a 28 px number input). |
| No top bar of our own | There is none. |
| Live preview, no Generate button | Every setting redraws. Course search has a Search button because it queries a remote service that forbids autocomplete; it is a lookup, not generation. |
| One control per value | Numbers are a single field. An unusable number stays visible with the reason beside it and changes nothing. |
| `data-atomm-export-button` exists and the `export` hook is registered | Loaded the built package in a browser: SDK 1.2.0 drew its button in the slot, `atomm.lifecycle.list()` returned `["export"]`, and the button's menu offered Download and Open in Studio. On 2026-12-06 the package built from this branch was run inside Atomm through the console's local debug: the platform drew its Export button, Open in Studio ran the hook ("Sent Hole 1 to Studio") and the platform's "Open in xTool Studio" dialog followed. Studio itself was not opened. Download was then tried too. Its first result was a file called `README.zip` with 45 files flat inside: the platform zips a list itself, names it after the first file, and keeps no folders, though the README points into `ornaments/`, `sheets/` and `box/`. The hook now hands over one ZIP, and the same test gave `pine-hollow-set.zip`, 2 MB, 45 files in their folders, every one of its 43 SVGs in mm with only the three processing colours and no `<text>`. |
| Export files are 1:1 in mm with a mm viewBox | `ornamentSvg` and `materialSheets`; unit tests. |
| Processing colours follow the export colour spec | Red stroke `#FE0002` cuts, blue stroke `#2366FF` scores, blue fill `#2366FF` engraves, on every leaf shape. A unit test fails if any other colour appears in an export. Until 2026-12-06 fills were black, which the spec files under "Other vector"; a review against the spec caught it. |
| Exported text needs no font | Captions are letter outlines (Lora, OFL), added as engraved fills. A unit test fails if `<text>` or `font-family` appears in an export; checked on a real export in a browser too. Latin scripts only: other characters are left out with a warning. |
| Every user-visible string in all 18 platform languages | 148 studio strings and 23 golf-module strings, each in 18 languages. Tests fail on a missing message or a changed placeholder, and when more than 8% of a language's sentences are still identical to the English (some words are legitimately the same). With the pseudo-language on, a scan of the 2D, 3D and Export views and the Tips found no interface text that bypassed the catalogue. **The translations are machine-written and unreviewed.** The engraved caption, file names and the README in a download stay English. |
| Language follows the platform | `atomm.app.getLocale()` is read before the studio renders. Seen running inside Atomm's local debug on 2026-12-06: its simulator set Japanese, the generator reloaded and came up in Japanese. One language tried. |
| Right-to-left | None of the 18 languages is right-to-left, and the platform does not set `dir`. The stylesheets use logical properties; mirrored layout has not been looked at. |
| Real courses load | Layouts come from Overpass, with OpenStreetMap's own API as a fallback and a shared 90-day store. Checked live on 2026-12-06 with every Overpass server down: a course never loaded before took 3 to 9 s, a repeat 0.25 s. Search is restricted to golf courses. Some courses have no hole-by-hole layout in OpenStreetMap; the studio says so. |
| Course API reachable from the platform | Deployed; the package is built with `VITE_COURSE_API_URL=https://ornaments.echofoxtrot.works`, and the API answers an allowed `Origin` with the CORS header and sends none to others, so their pages cannot read the answer (the request itself is still served). **The allow-list was wrong until 2026-12-06:** Atomm frames a published generator from `https://<name>.generator.atommapps.com` (read off a published generator's frame), not from `www.atomm.com`, so course search would have failed for everyone on the platform. `.generator.atommapps.com` is now an allowed suffix in `wrangler.jsonc`, and the deployed Worker carries it: on 2026-12-06 a search request with `Origin: https://golf-course-ornaments.generator.atommapps.com` came back with the matching CORS header, and one from `http://localhost:5184` with none. Still not seen working inside Atomm: local debug frames `http://localhost`, which the API rightly refuses, so search can only be tried there once the package is uploaded. |
| Sheet nesting and a single sheet, inside Atomm | Run in Atomm's local debug on 2026-12-06 from the packaged build: "Nest sheets" started the WebAssembly worker in the platform's frame and took the invented 18-hole set from 18 sheets to 12 in under half a minute. With `rough-1.svg` chosen as the cut file, Open in Studio ran the hook ("Sent rough-1.svg to Studio") and the platform's dialog followed; Studio itself was not opened. Download then gave `pine-hollow-set.zip`, 2 MB, 37 files in `ornaments/`, `sheets/` and `box/`, its 35 SVGs in mm with only the three processing colours and no `<text>`, `<use>`, `<style>` or transform, and a README crediting sparrow. German and Japanese were switched through the simulator and showed the nesting strings translated. Local debug only: a published frame's policy could still differ. The Export view was then changed to draw every file as a tile (the selected ornament or box, then each sheet), and that package (commit 0a655a7, 37 files, 773 KB zipped) was run the same way: the tiles showed in the platform's frame, clicking `rough-2.svg` picked it and the Cut file select followed, nesting redrew 18 sheet tiles as 12, and Open in Studio sent the picked sheet. Download was not repeated on that build, and picking a tile from the keyboard has not been tried. |
| Each part has one root-level `<g>` | One named group per piece; unit tests. |
| Tips is a native dialog, one slide at a time | Seven slides whose pictures are the ornament, the cut file and the lid of the box on screen. The seventh was added with the box and has not been looked at in every language. |
| Nothing animates on load or loops | The 3D view draws only when something changes; there is no render loop and no idle motion. |
| All URLs relative; SDK script present exactly once | `npm run verify:atomm`, locally and in CI on every push to `main`. |
| The grouping spec ([svg-group-spec](https://dev.atomm.com/docs/export/svg-group-spec)) | Read in full on 2026-12-06 against a file taken from the deployed studio's Export view: four sibling groups under the root (`back`, `frame`, `hole`, `plaque`), each with `id` and `data-name`, none nested, no `<use>`, `<style>`, `<text>` or transform, size in mm with a matching viewBox, and only the three processing colours. The spec also asks that a part be moved and rotated in Studio after import; that has not been done. |

## Not yet checked

- Below 960 px the regions stack with the canvas first and export pinned to the bottom, with no sideways scroll: looked at once at 800 px wide, in English. Not looked at on a phone, or in a long language.
- Keyboard-only use end to end, and a screen reader.
- The colour-contrast of the preview palettes (they are not interface colours, but the captions are drawn in them).
- Course search from the uploaded package. The Worker now carries the allow-list, but in local debug search still fails (the frame is `http://localhost`, refused by design; the studio shows its "service cannot be reached" alert), so it has not been seen working inside Atomm. Whether the reviewers' sandbox frames the package from the same host as a published generator is not known.
- Course search ranks poorly for some names: "pebble" returns a road, "augusta national" returns other clubs first, and places that are not courses appear when they carry a course's holes. A reviewer who types a famous name may not find it.
- With a real course loaded, the "Holes (invented course)" and "Seed (invented course)" controls stay on screen and do nothing.
- The platform's automatic security review: its criteria are not published. The package calls one outside host, the course API.
- A file opened in Atomm Studio or cut on a machine.

## Listing

The name, both descriptions and the crafts are in [listing.md](listing.md); the cover and five screenshots (3200 × 2400, 4:3) are in [media/](media/). The photograph is the one piece missing.
