# Ornament Generator

Browser studio for laser-cut, three-layer Christmas ornaments, built to run on [Atomm](https://www.atomm.com/creativetools). The first ornament type draws golf course holes, one ornament per hole, and can generate the full set for a course.

**Status: live at https://ornaments.echofoxtrot.works, not yet on Atomm.** It draws invented courses, loads real ones from OpenStreetMap, previews each hole in 2D and 3D, and exports cut files for one ornament or a full set, through Atomm's export button when it runs there. It has not been submitted to Atomm: [atomm/review-readiness.md](atomm/review-readiness.md) lists what is left. See [docs/architecture.md](docs/architecture.md) for the design, the known gaps and the build order.

## Develop

Needs Node 22.22.2 or newer (`.nvmrc`).

```bash
npm install
npm run dev        # the studio
npm run dev:api    # the course API, needed only to search for real courses
```

Then `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`.

## Layout

```
packages/core          ornament-agnostic contracts, project config, SVG primitives
packages/module-golf   the golf module
apps/generator         the SvelteKit studio and the Atomm adapter
workers/course-api     Cloudflare Worker: course search and layout from OpenStreetMap
docs/                  architecture
```
