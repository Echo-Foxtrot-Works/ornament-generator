# Course API

A Cloudflare Worker that finds golf courses and returns their OpenStreetMap layout. The studio calls it; the browser never talks to the map services directly.

| Route | Returns | Cached at the edge |
| --- | --- | --- |
| `GET /v1/courses/search?q=<name>` | `{ results: [{ id, name, detail }] }`, golf courses only, `id` is `way/<n>` or `relation/<n>` | 1 day |
| `GET /v1/courses/way/<n>` and `/relation/<n>` | `{ elements: [...] }`: the course, then its `golf=*` features with geometry, in Overpass's shape | 7 days |
| `GET /health` | `{ ok: true }` | no |

Errors are `{ error: "<message for the person>" }` with a 4xx or 5xx status, and are never cached.

It does not interpret the layout. `packages/module-golf/src/source/osm.ts` turns the elements into holes, so a parser fix needs no cache flush here.

## Where the data comes from

- **Search:** [Nominatim](https://nominatim.org). Its [usage policy](https://operations.osmfoundation.org/policies/nominatim/) allows at most one request a second, forbids autocomplete, and requires an identifying User-Agent. The studio searches only when the person presses Search, and the cache absorbs repeats.
- **Layout:** [Overpass](https://wiki.openstreetmap.org/wiki/Overpass_API). The public servers are often overloaded, one at a time: they queue a request for tens of seconds or answer with an HTML error page. `OVERPASS_URLS` lists several; each is given 20 seconds, then the next is tried. When all fail the Worker answers 503 and the studio keeps showing the previous course.

Both are free services run by volunteers. If the studio becomes popular, host an Overpass instance or keep fetched courses in R2 instead of leaning on them harder.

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

### Known weak point

Real-course layouts depend on public Overpass servers. On the day of the first deploy every one tried was failing (at capacity, database offline, or unreachable), so `/v1/courses/<id>` answered 503 while search worked. The edge cache is also per Cloudflare location, so each location has to fetch a course once. Storing fetched courses in KV or R2 would make a course load once, for everyone, for good; it would not help the first fetch while the servers are down.
