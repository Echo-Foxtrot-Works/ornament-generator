# Course API

A Cloudflare Worker that finds golf courses and returns their OpenStreetMap layout. The studio calls it; the browser never talks to the map services directly.

| Route | Returns | Cached at the edge |
| --- | --- | --- |
| `GET /v1/courses/search?q=<name>` | `{ results: [{ id, name, detail }] }`, golf courses only, `id` is `way/<n>` or `relation/<n>` | 1 day |
| `GET /v1/courses/way/<n>` and `/relation/<n>` | `{ elements: [...] }`: the course, then its `golf=*` features with geometry, in Overpass's shape | 7 days at the edge, 90 days in the shared store |
| `GET /health` | `{ ok: true }` | no |

Errors are `{ error: "<message for the person>" }` with a 4xx or 5xx status, and are never cached.

It does not interpret the layout. `packages/module-golf/src/source/osm.ts` turns the elements into holes, so a parser fix needs no cache flush here.

## Where the data comes from

- **Search:** [Nominatim](https://nominatim.org), asked for golf courses only (`[leisure=golf_course] <what was typed>`), which matches on the course's name and on where it is. A plain search is the fallback. Its [usage policy](https://operations.osmfoundation.org/policies/nominatim/) allows at most one request a second, forbids autocomplete, and requires an identifying User-Agent. The studio searches only when the person presses Search, and the cache absorbs repeats.
- **Layout, first choice:** [Overpass](https://wiki.openstreetmap.org/wiki/Overpass_API), which can return exactly a course's golf features. The public servers are often overloaded or broken, one at a time or all together, so every server in `OVERPASS_URLS` is asked at once and the first usable answer wins. None is waited on for more than 6 seconds.
- **Layout, fallback:** [OpenStreetMap's own API](https://wiki.openstreetmap.org/wiki/API_v0.6), when no Overpass server answers. It is dependable but cannot filter: the Worker fetches the course's outline, then everything mapped in its bounding box (several megabytes for a course in a town), and keeps the golf features that lie inside the outline. The box usually holds neighbouring courses' holes too. This API is meant for editors, which is why it comes second.
- **Kept:** a fetched course goes into Workers KV (`COURSES`) for 90 days, shared by every Cloudflare location. A course is fetched from the map services once, however many people open it; after that it loads in a fraction of a second even with every map service down.

All of these are free services run by volunteers. If the studio becomes popular, build the course data from an OpenStreetMap extract instead of leaning on them harder.

What search finds is what OpenStreetMap calls the course, which is not always what golfers call it (on the day this was written, Pebble Beach Golf Links was named "Us open" there).

## Run it

```bash
npm run dev:api   # http://localhost:8797; the studio's dev server proxies /v1 to it
npm test -w @ornaments/course-api
```

The tests pass in the network and the cache as arguments, so they run in plain Node without the Workers runtime.

## Deployment

Live at **https://ornaments.echofoxtrot.works** since 2026-12-06: one Worker, `ornament-generator`, in the Cloudflare account that holds the `echofoxtrot.works` zone. It serves the studio as static files and this API on `/v1`, so the studio calls the API same-origin.

```bash
npm run deploy    # from the repo root: builds the public site, then `wrangler deploy`
```

- The custom domain is declared in `wrangler.jsonc` (`routes`, `custom_domain: true`); Cloudflare creates the DNS record and certificate on deploy.
- `UPSTREAM_USER_AGENT` names the site, as both map services ask.
- `workers.dev` and preview URLs are off.
- The Atomm package is a separate build that calls this origin: `VITE_COURSE_API_URL=https://ornaments.echofoxtrot.works npm run package:atomm`. `https://www.atomm.com` and `*.atomm.com` are in the CORS allow-list.

Deploys are run by hand from a checkout. CI does not deploy.

### How it behaved on the day it shipped

Every public Overpass server tried was failing (at capacity, database offline, or unreachable). With the fallback in place, a course never loaded before took 3 to 9 seconds and a repeat 0.25 seconds. Before the fallback the same request took a minute to fail.
