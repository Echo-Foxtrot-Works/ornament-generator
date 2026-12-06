# Atomm submission: where it stands

Checked against the self-check in Atomm's [design.md](https://dev.atomm.com/design.md) and the [layout-3 template](https://dev.atomm.com/templates/layout-3-generate.skeleton.html), both read on 2026-12-06. Nothing has been submitted.

## Blocking

An audit against design.md on 2026-12-06 found rules this studio does not meet. None is fixed yet:

- Some controls are off the size rules: search results can be 48 px tall, and one input, one select and the search box are wider than the standard 92 and 110 px.
- A course load takes seconds and shows no stage, number or Cancel in the preview.
- Zoom has no wheel or pinch, the readout opens no menu, and the icon buttons have no tooltips.
- Number fields do not support drag or Shift and Alt stepping.
- The Export view draws a fifth overlay on the canvas (the file facts), and the parameters header holds a summary where the template has the unit toggle.
- Messages do not use the platform's alert pattern (tint, icon, red for errors).
- The Tips dialog nests two scrolling areas.
- The hole list is marked up as a listbox but has 36 tab stops and no arrow keys.

Earlier versions of this page said "nothing known" here and marked several rows below as met on thin evidence. Rows below have not all been re-examined.

## Met, and how it was checked

| Requirement | How |
| --- | --- |
| One of the five layouts; rails 320 px | Layout 3, built on the template's markup and the platform's stylesheet (`apps/generator/src/lib/atomm/atomm-design.css`, vendored). Looked at in a browser. |
| View tabs top-centre, Tips top-end, zoom bottom-start, export in the rail footer and pinned | Looked at in a browser at 1360 × 820. |
| No top bar of our own | There is none. |
| Live preview, no Generate button | Every setting redraws. Course search has a Search button because it queries a remote service that forbids autocomplete; it is a lookup, not generation. |
| One control per value | Numbers are a single field. An unusable number stays visible with the reason beside it and changes nothing. |
| `data-atomm-export-button` exists and the `export` hook is registered | Loaded the built package in a browser: SDK 1.2.0 drew its button in the slot, `atomm.lifecycle.list()` returned `["export"]`, and the button's menu offered Download and Open in Studio. Neither was chosen, so the hand-off itself is covered only by the bridge's unit tests. |
| Export files are 1:1 in mm with a mm viewBox | `ornamentSvg` and `materialSheets`; unit tests. |
| Processing colours follow the export colour spec | Red stroke `#FE0002` cuts, blue stroke `#2366FF` scores, blue fill `#2366FF` engraves, on every leaf shape. A unit test fails if any other colour appears in an export. Until 2026-12-06 fills were black, which the spec files under "Other vector"; a review against the spec caught it. |
| Exported text needs no font | Captions are letter outlines (Lora, OFL), added as engraved fills. A unit test fails if `<text>` or `font-family` appears in an export; checked on a real export in a browser too. Latin scripts only: other characters are left out with a warning. |
| Every user-visible string in all 18 platform languages | 99 studio strings and 22 golf-module strings, each in 18 languages. Tests fail on a missing message, a changed placeholder or English left in place. With the pseudo-language on, a scan of the 2D, 3D and Export views and the Tips found no interface text that bypassed the catalogue. **The translations are machine-written and unreviewed.** The engraved caption, file names and the README in a download stay English. |
| Language follows the platform | `atomm.app.getLocale()` is read before the studio renders. SDK 1.2.0 loaded outside the platform has no `app`, so this path is covered by unit tests of the locale mapping only, not seen running inside Atomm. |
| Right-to-left | None of the 18 languages is right-to-left, and the platform does not set `dir`. The stylesheets use logical properties; mirrored layout has not been looked at. |
| Real courses load | Layouts come from Overpass, with OpenStreetMap's own API as a fallback and a shared 90-day store. Checked live on 2026-12-06 with every Overpass server down: a course never loaded before took 3 to 9 s, a repeat 0.25 s. Search is restricted to golf courses. Some courses have no hole-by-hole layout in OpenStreetMap; the studio says so. |
| Course API reachable from the platform | Deployed; the package is built with `VITE_COURSE_API_URL=https://ornaments.echofoxtrot.works`, and the API answers `https://www.atomm.com` with the CORS header (checked with a request carrying that Origin) and refuses other origins. Not yet called from inside Atomm. |
| Each part has one root-level `<g>` | One named group per piece; unit tests. |
| Tips is a native dialog, one slide at a time | Six slides whose pictures are the ornament and cut file on screen. Looked at in a browser. |
| Nothing animates on load or loops | The 3D view draws only when something changes; there is no render loop and no idle motion. |
| All URLs relative; SDK script present exactly once | `npm run verify:atomm`, which CI runs. |

## Not yet checked

- Below 960 px, where the regions stack. The platform's rules for it are in the stylesheet; the studio's additions have one rule for it and it has not been looked at.
- Keyboard-only use end to end, and a screen reader.
- The colour-contrast of the preview palettes (they are not interface colours, but the captions are drawn in them).
- The platform's grouping spec in full ([svg-group-spec](https://dev.atomm.com/docs/export/svg-group-spec)): the one-group-per-part rule is met, the rest of the document has not been read against the output.
- A file opened in Atomm Studio or cut on a machine.

## Listing

Draft copy is in [listing.md](listing.md). The media it needs (3200 × 2400 screenshots, a cover that reads at 272 × 204) has not been made.
