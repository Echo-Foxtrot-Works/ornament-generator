# Course API

A Cloudflare Worker that finds golf courses and returns their OpenStreetMap layout. The studio calls it; the browser never talks to the map services directly.

| Route | Returns | Kept |
| --- | --- | --- |
| `GET /v1/courses/search?q=<name>` | `{ results: [{ id, name, detail }] }`, golf courses only. `id` is `way/<n>` or `relation/<n>`, the course's outline, or `hole/<n>` for a course with holes mapped but no outline. `q` is 3 to 80 characters | 1 day in the edge cache; 5 minutes when the look for courses without an outline could not be finished |
| `GET /v1/courses/way/<n>`, `/relation/<n>` and `/hole/<n>` | `{ elements: [...] }`: the course, then its `golf=*` features with geometry, in Overpass's shape, then the woods (`natural=wood`, `landuse=forest`, as ways only) and single trees (`natural=tree`, as nodes with `lat` and `lon`) in and beside it | 7 days in the edge cache; 90 days in the shared store, or 7 when it came from the fallback |
| `GET /health` | `{ ok: true }` | no |

`<n>` is 1 to 12 digits with no leading zero: `42` and `042` would be one course under two cache entries, so `042` is a 404. Under `/v1` only `GET` is served (and `OPTIONS` for preflights).

A successful answer tells the browser to keep it for 1 hour (`cache-control: public, max-age=3600`), whichever cache it came from. Errors are `{ error: "<message for the person>" }` with a 4xx or 5xx status and `cache-control: no-store`.

Every JSON answer carries `x-content-type-options: nosniff` and `referrer-policy: strict-origin-when-cross-origin`.

It does not interpret the layout. `packages/module-golf/src/source/osm.ts` turns the elements into holes, so a parser fix needs no cache flush here.

## Where the data comes from

- **Search:** [Nominatim](https://nominatim.org), asked for golf courses only (`[leisure=golf_course] <what was typed>`), which matches on the course's name and on where it is. A plain search is the fallback. Its [usage policy](https://operations.osmfoundation.org/policies/nominatim/) allows at most one request a second, forbids autocomplete, and requires an identifying User-Agent. The studio searches only when the person presses Search, and the cache absorbs repeats.
- **Courses without an outline:** some courses have every hole mapped and nothing tagged `leisure=golf_course`, so no search for golf courses can find them; Flying Horse North in Colorado is one. Their name is usually on something else, such as a housing estate. When the filtered search finds no course whose name shares a telling word with what was typed (it answers an unknown name with unrelated courses), the plain search's places are used: up to three that carry the name and whose box is at most 0.004 square degrees are looked in for `golf=hole` ways, by one Overpass query, or through OpenStreetMap's API for the first place alone when no Overpass server answers. A place with holes is offered under its own name as `hole/<n>`: its hole numbered 1, or failing that its lowest id.
- **Layout of such a course:** `hole/<n>` is the run of holes around that one. Everything tagged `golf=*` within 2.5 km of it is fetched (Overpass `around`, or a box from OpenStreetMap's API), then the Worker keeps the holes whose lines chain from it, each within 300 m of one already kept, and the features within 150 m of those lines. Woods within 500 m of the holes found and single trees within 150 m are fetched with them: not everything within 2.5 km, which in a town is every street tree. A wood mapped as a relation is never fetched; it may be a national forest. A neighbouring course closer than that would be joined to it. The query tests that the way is a hole, and anything else is a 404. The first element is `{ type: "holes" }` where an outline's would be.
- **Layout, first choice:** [Overpass](https://wiki.openstreetmap.org/wiki/Overpass_API), which can return exactly a course's golf features. The public servers are often overloaded or broken, one at a time or all together, so every server in `OVERPASS_URLS` is asked at once and the first usable answer wins; the others are cancelled. None is waited on for more than 6 seconds. The query itself tests that the id is a golf course (`way(<n>)[leisure=golf_course]`), so an id that is a forest or a country costs the server a lookup, not a search of its area. An answer that is not JSON, that carries a remark about running out of time or memory, or that is empty is not trusted: an empty one may be a mirror that has not caught up, so the fallback decides.
- **Layout, fallback:** [OpenStreetMap's own API](https://wiki.openstreetmap.org/wiki/API_v0.6), when no Overpass server gives a usable answer. It is dependable but cannot filter. The Worker fetches the element alone and stops with a 404 unless it is tagged `leisure=golf_course`; then its outline; then everything mapped in the outline's bounding box (several megabytes for a course in a town), and keeps the golf features that lie inside the outline. The box usually holds neighbouring courses' holes too. This API is meant for editors, which is why it comes second.
- **Kept:** a fetched course goes into Workers KV (`COURSES`), shared by every Cloudflare location: for 90 days when Overpass supplied it, for 7 when the fallback did. Each location's edge cache keeps it for 7 days. A request that finds the course in either makes no call to the map services. A course with nothing mapped inside it stays out of the shared store and is kept at the edge for 1 hour only: it may not be mapped yet, or the answer may have been cut short.

All of these are free services run by volunteers. If the studio becomes popular, build the course data from an OpenStreetMap extract instead of leaning on them harder.

## What keeps load off the map services

An anonymous caller must not be able to use this Worker to load volunteer-run servers. Besides the caches:

- **Narrow requests.** Only the routes above; anything else is a 404 before any call goes out.
- **Capped reads.** A map service's answer is read as a stream and abandoned once it passes a limit, rather than buffered: 2 MB for a search, 6 MB for a course from Overpass, 25 MB for an area from the OpenStreetMap API. A course whose bounding box is over 0.02 square degrees is refused before its area is fetched.
- **Remembered failures.** For a course, "no golf course with that id" is kept in the edge cache for 1 day and "the map services are busy" (503) for 60 seconds, and replayed from there. Neither goes into the shared store. Search failures are not remembered.
- **One fetch for simultaneous requests.** Requests for the same uncached course or search that overlap in one Worker isolate share one round of upstream calls and its answer or failure. This holds within an isolate only; two isolates or two locations each fetch once. A request does not join work that started more than 30 seconds earlier.
- **A rate limit.** `REQUEST_LIMITER` in `wrangler.jsonc` allows 60 requests a minute per client and Cloudflare location, on everything but `/health`. The client is its IPv4 address, or the /64 of its IPv6 address, since an IPv6 customer holds a whole /64.

## Who may call it from a page

The studio on the public site is same-origin and needs nothing. Another site's page gets `access-control-allow-origin` when its `Origin` is listed exactly in `ALLOWED_ORIGINS`, or is an `https` origin on the default port whose host ends with an entry of `ALLOWED_ORIGIN_SUFFIXES`. With `.atomm.com` that means `https://studio.atomm.com` and `https://a.b.atomm.com`, but not `http://`, not `https://studio.atomm.com:8443`, and not the bare `https://atomm.com`.

What search finds is what OpenStreetMap calls the course, which is not always what golfers call it (on the day this was written, Pebble Beach Golf Links was named "Us open" there).

## Run it

```bash
npm run dev:api   # http://localhost:8797; the studio's dev server proxies /v1 to it
npm test -w @ornaments/course-api
```

The tests pass in the network and the cache as arguments, so they run in plain Node without the Workers runtime.

## Deployment

Live at **https://ornaments.echofoxtrot.works** since 2026-12-06: one Worker, `ornament-generator`, in the Cloudflare account that holds the `echofoxtrot.works` zone. The account id is not in `wrangler.jsonc`: wrangler reads `CLOUDFLARE_ACCOUNT_ID` from the environment or from an untracked `.env` here (copy `.env.example`). To send your own User-Agent to the map services while developing, copy `.dev.vars.example` to `.dev.vars`. It serves the studio as static files and this API on `/v1`, so the studio calls the API same-origin.

A push to `main` deploys it. `.github/workflows/ci.yml` verifies the commit (lint, typecheck, tests, the public build, a dry run of the Worker, the Atomm build), then its `deploy` job builds the site, runs `wrangler deploy` with the wrangler the lockfile pins, and smoke-tests what is live with `scripts/verify-deployment.mjs`: the page answers, the API is routed to the Worker, and `/health` names the commit that was just deployed (CI passes it as the `DEPLOYMENT_COMMIT` variable; a new version takes a moment to reach every location, so the script waits for it). A pull request is verified and never deployed.

The smoke test can only check what it can reach. Cloudflare's bot protection on this zone refuses GitHub's runners: every path answered 403 on the first deploy, while the same requests from a laptop answered 200. The script recognises that (Cloudflare's own marker on the answer, on every path) and reports it as a warning on the run, "Deployment not checked", instead of failing a deploy that worked and with it the Atomm package. To have the check really run from CI, let that caller through in the zone's security settings: turn off Bot Fight Mode, or add a WAF rule that skips it for the check's user agent, `ornament-generator-deploy-check`.

The job runs in the GitHub environment `production`, which only `main` may use and which holds two secrets:

| Secret | What it is |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | A Cloudflare API token that may edit Workers scripts, routes and KV in this account ("Edit Cloudflare Workers" template, limited to this account and the `echofoxtrot.works` zone) |
| `CLOUDFLARE_ACCOUNT_ID` | The account id, the same value the local `.env` holds |

After the deploy the `package-atomm` job builds the Atomm package against the live API and keeps the zip and its checksum as an artifact for 30 days. `.github/workflows/release-atomm.yml` then publishes that artifact as the GitHub release `atomm-v<version>`, where the version is the root `package.json`'s; if that release exists already it does nothing, so a package is published once per version bump. It can also be run by hand with a CI run's id.

By hand, from the repo root, with the account id in `.env`:

```bash
npm run deploy    # builds the public site, then `wrangler deploy`. /health then names no commit
```

### Security headers on the static files

The Worker's code only sees `/health` and `/v1/*`; every other path is a static file served by the assets binding, which reads a `_headers` file from the directory it serves. The generator's build ends by running `scripts/write-static-headers.mjs`, which writes `apps/generator/dist/_headers`:

- for every path: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` and `Strict-Transport-Security`;
- for `/_app/immutable/*`, whose file names contain a hash of their contents: `Cache-Control: public, max-age=31536000, immutable`.

The policy allows scripts from the site's own origin plus the inline script SvelteKit starts the app from, by the SHA-256 hash of its text. That text changes with every build, which is why the file is generated and not checked in. Styles may be inline (Svelte sets `style` attributes at run time), images may be `data:` or `blob:`, connections go to the same origin only, and the site may not be framed.

The Atomm build (`VITE_SITE_ENV=atomm`) gets no `_headers`: Atomm serves that package, and the policy would block the platform's SDK script. `npm run verify:atomm` fails if one is there. In the other direction, `npm run deploy -w @ornaments/course-api` first runs `write-static-headers.mjs --check` and stops unless `dist` has a `_headers` that covers the inline scripts of the pages in it, so an Atomm build left in `dist` is not published.

`npm run test:scripts` tests the hashing. The built site was loaded in a browser from a local server sending these headers, and the 2D, 3D and export views showed no policy violations. How Cloudflare applies the file to the live site has not been observed: check the response headers after the next deploy.

- The custom domain is declared in `wrangler.jsonc` (`routes`, `custom_domain: true`); Cloudflare creates the DNS record and certificate on deploy.
- `UPSTREAM_USER_AGENT` names the site, as both map services ask.
- `workers.dev` and preview URLs are off.
- The Atomm package is a separate build that calls this origin: `VITE_COURSE_API_URL=https://ornaments.echofoxtrot.works npm run package:atomm`. `https://www.atomm.com` and `https://*.atomm.com` are in the CORS allow-list (see above).

Deploys are run by hand from a checkout. CI does not deploy.

### How it behaved on the day it shipped

Every public Overpass server tried was failing (at capacity, database offline, or unreachable). With the fallback in place, a course never loaded before took 3 to 9 seconds and a repeat 0.25 seconds. Before the fallback the same request took a minute to fail.
