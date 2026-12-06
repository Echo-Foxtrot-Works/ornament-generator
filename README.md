# Ornament Generator

Browser studio for laser-cut, three-layer Christmas ornaments, built to run on [Atomm](https://www.atomm.com/creativetools). The first ornament type draws golf course holes, one ornament per hole, and can generate the full set for a course.

**Status: live at https://ornaments.echofoxtrot.works, not yet on Atomm.** It draws invented courses, loads real ones from OpenStreetMap, previews each hole in 2D and 3D, and exports cut files for one ornament or a full set, through Atomm's export button when it runs there. It has not been submitted to Atomm: [atomm/review-readiness.md](atomm/review-readiness.md) lists what is left. See [docs/architecture.md](docs/architecture.md) for the design, the known gaps and the build order.

## Develop

Needs Node 22 (`.nvmrc` pins 22.22.2, the version CI uses).

```bash
npm install
npm run dev        # the studio
npm run dev:api    # the course API, needed only to search for real courses; run `npm run build` once first, it serves the built site too
```

Then `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. `.github/workflows/ci.yml` runs the same, plus the Worker bundle and the Atomm package check; it has not run yet, because the repository has no remote.

Deploying needs `workers/course-api/.env` with your Cloudflare account id (copy `.env.example`).

## Layout

```
packages/core          ornament-agnostic contracts, project config, SVG primitives
packages/module-golf   the golf module
apps/generator         the SvelteKit studio and the Atomm adapter
workers/course-api     Cloudflare Worker: course search and layout from OpenStreetMap
scripts/               build steps and checks: security headers, licence texts, the Atomm package
atomm/                 the Atomm listing text and the review checklist
docs/                  architecture
```

## Licence

MIT, see [LICENSE](LICENSE). The Lora glyph data is under the SIL Open Font Licence and Atomm's stylesheet is Atomm's. Map data is © OpenStreetMap contributors, ODbL.
