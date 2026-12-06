/**
 * The course API: finds golf courses and returns their OpenStreetMap layout.
 *
 * It is a thin, cached front for two public services, so the browser never
 * talks to them directly: Nominatim (search by name) and Overpass (a course's
 * `golf=*` features). It does not interpret the layout; the golf module's
 * parser does, so a parser fix needs no cache flush here.
 */

export interface Env {
  ALLOWED_ORIGINS: string;
  ALLOWED_ORIGIN_SUFFIXES: string;
  NOMINATIM_ORIGIN: string;
  /** Overpass interpreter endpoints, comma-separated. Tried in order until one answers. */
  OVERPASS_URLS: string;
  UPSTREAM_USER_AGENT: string;
  REQUEST_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** What the handler needs from its surroundings, passed in so tests can stand in for the network and the cache. */
export interface Deps {
  fetch(input: string, init?: RequestInit): Promise<Response>;
  cache?: { match(key: string): Promise<Response | undefined>; put(key: string, response: Response): Promise<void> };
  /** Lets a cache write finish after the response has gone out. */
  defer?(work: Promise<unknown>): void;
}

export interface CourseResult {
  /** "way/123" or "relation/123". */
  id: string;
  name: string;
  /** Where it is, to tell courses of the same name apart. */
  detail: string;
}

const SEARCH_TTL_S = 86_400;
const COURSE_TTL_S = 7 * 86_400;
const BROWSER_TTL_S = 3_600;
// Per attempt. A loaded Overpass server queues a request rather than refusing it, so give up and try the next.
const UPSTREAM_TIMEOUT_MS = 20_000;
const MAX_COURSE_BYTES = 6_000_000;
// Bump when the shape of a cached body changes.
const CACHE_VERSION = "v1";

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const BUSY = "The map data service is busy. Please try again in a minute.";

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
}

function allowedOrigin(request: Request, env: Env): string | undefined {
  const origin = request.headers.get("origin");
  if (!origin) return undefined;
  const list = (value: string) => value.split(",").map((entry) => entry.trim()).filter(Boolean);
  if (list(env.ALLOWED_ORIGINS).includes(origin)) return origin;
  let host: string;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:") return undefined;
    host = url.hostname;
  } catch {
    return undefined;
  }
  return list(env.ALLOWED_ORIGIN_SUFFIXES).some((suffix) => host.endsWith(suffix)) ? origin : undefined;
}

function withCors(response: Response, origin: string | undefined): Response {
  const headers = new Headers(response.headers);
  headers.append("vary", "Origin");
  if (origin) headers.set("access-control-allow-origin", origin);
  return new Response(response.body, { status: response.status, headers });
}

async function upstream(deps: Deps, env: Env, url: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await deps.fetch(url, { ...init, headers: { ...init.headers, "user-agent": env.UPSTREAM_USER_AGENT, accept: "application/json" }, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  } catch {
    throw new HttpError(503, BUSY);
  }
  // Both services answer 429 or 504 under load; anything else unexpected is theirs to explain, not ours to relay.
  if (!response.ok) throw new HttpError(response.status === 429 || response.status >= 500 ? 503 : 502, BUSY);
  return response;
}

interface NominatimPlace {
  osm_type?: unknown;
  osm_id?: unknown;
  category?: unknown;
  type?: unknown;
  name?: unknown;
  display_name?: unknown;
}

async function nominatim(deps: Deps, env: Env, query: string): Promise<CourseResult[]> {
  const url = `${env.NOMINATIM_ORIGIN}/search?format=jsonv2&limit=20&q=${encodeURIComponent(query)}`;
  const places: unknown = await (await upstream(deps, env, url, { headers: { "accept-language": "en" } })).json().catch(() => []);
  return (Array.isArray(places) ? (places as NominatimPlace[]) : []).flatMap((place): CourseResult[] => {
    if (place?.category !== "leisure" || place.type !== "golf_course") return [];
    // A course mapped as a single point has no area to look for holes in.
    if (place.osm_type !== "way" && place.osm_type !== "relation") return [];
    if (typeof place.osm_id !== "number" || !Number.isSafeInteger(place.osm_id) || place.osm_id <= 0) return [];
    const [first, ...rest] = (typeof place.display_name === "string" ? place.display_name : "").split(",").map((part) => part.trim());
    const name = typeof place.name === "string" && place.name ? place.name : first;
    if (!name) return [];
    return [{ id: `${place.osm_type}/${place.osm_id}`, name, detail: rest.join(", ").slice(0, 120) }];
  });
}

async function search(deps: Deps, env: Env, query: string): Promise<{ results: CourseResult[] }> {
  const results = await nominatim(deps, env, query);
  // "Pebble Beach" alone finds the town; ask again the way a person would.
  if (results.length || /golf/i.test(query)) return { results };
  return { results: await nominatim(deps, env, `${query} golf course`) };
}

interface OverpassElement {
  type?: unknown;
  id?: unknown;
  tags?: Record<string, unknown>;
  geometry?: unknown;
  members?: unknown;
}

async function course(deps: Deps, env: Env, type: "way" | "relation", id: string): Promise<{ elements: unknown[] }> {
  // The course itself first, then everything tagged golf=* inside it, with geometry.
  const query = `[out:json][timeout:25];${type}(${id})->.course;.course out tags center;.course map_to_area->.a;nwr(area.a)[golf];out tags geom;`;
  const endpoints = env.OVERPASS_URLS.split(",").map((entry) => entry.trim()).filter(Boolean);
  let parsed: { elements?: unknown } | undefined;
  let failure: unknown = new HttpError(503, BUSY);
  // The public Overpass servers are often overloaded one at a time, so each is a fallback for the others.
  for (const endpoint of endpoints) {
    try {
      const response = await upstream(deps, env, endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `data=${encodeURIComponent(query)}` });
      const text = await response.text();
      if (text.length > MAX_COURSE_BYTES) throw new HttpError(502, "That course's map data is too large to load.");
      // Overpass reports overload as an HTML or XML page, sometimes with a 200 status.
      parsed = JSON.parse(text) as { elements?: unknown };
      break;
    } catch (error) {
      failure = error instanceof HttpError && error.status === 502 ? error : new HttpError(503, BUSY);
    }
  }
  if (!parsed) throw failure;
  const elements = (Array.isArray(parsed.elements) ? parsed.elements : []) as OverpassElement[];
  // Only ever a golf course: this must not become a way to pull arbitrary areas out of Overpass.
  if (elements[0]?.tags?.leisure !== "golf_course") throw new HttpError(404, "No golf course with that id was found.");
  return {
    elements: elements.map((element) => ({
      type: element.type,
      id: element.id,
      tags: element.tags,
      ...(element.geometry ? { geometry: element.geometry } : {}),
      ...(Array.isArray(element.members) ? { members: (element.members as { role?: unknown; geometry?: unknown }[]).map((member) => ({ role: member.role, geometry: member.geometry })) } : {}),
    })),
  };
}

/** Serves `load()` from the cache when it can; stores a fresh answer for `ttl` seconds. */
async function cached(deps: Deps, key: string, ttl: number, load: () => Promise<unknown>): Promise<Response> {
  const cacheKey = `https://course-api.cache/${CACHE_VERSION}/${key}`;
  const hit = await deps.cache?.match(cacheKey);
  if (hit) return hit;
  const body = JSON.stringify(await load());
  const store = deps.cache?.put(cacheKey, new Response(body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${ttl}` } }));
  if (store) {
    if (deps.defer) deps.defer(store);
    else await store;
  }
  return new Response(body, { headers: { "content-type": "application/json; charset=utf-8" } });
}

async function route(request: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/health") return json({ ok: true });
  if (request.method !== "GET") throw new HttpError(405, "Only GET is supported.");

  if (env.REQUEST_LIMITER) {
    const { success } = await env.REQUEST_LIMITER.limit({ key: request.headers.get("cf-connecting-ip") ?? "unknown" });
    if (!success) throw new HttpError(429, "Too many requests. Please wait a minute.");
  }

  let response: Response | undefined;
  if (url.pathname === "/v1/courses/search") {
    const query = (url.searchParams.get("q") ?? "").trim().replace(/\s+/g, " ");
    if (query.length < 3 || query.length > 80) throw new HttpError(400, "Search for a course by name, using 3 to 80 characters.");
    response = await cached(deps, `search/${encodeURIComponent(query.toLowerCase())}`, SEARCH_TTL_S, () => search(deps, env, query));
  }
  const match = /^\/v1\/courses\/(way|relation)\/(\d{1,12})$/.exec(url.pathname);
  if (match) {
    const [, type, id] = match as unknown as [string, "way" | "relation", string];
    response = await cached(deps, `course/${type}/${id}`, COURSE_TTL_S, () => course(deps, env, type, id));
  }
  if (!response) throw new HttpError(404, "Not found.");

  const headers = new Headers(response.headers);
  headers.set("cache-control", `public, max-age=${BROWSER_TTL_S}`);
  return new Response(response.body, { status: 200, headers });
}

export async function handle(request: Request, env: Env, deps: Deps): Promise<Response> {
  const origin = allowedOrigin(request, env);
  if (request.method === "OPTIONS") {
    return withCors(new Response(null, { status: 204, headers: { "access-control-allow-methods": "GET", "access-control-max-age": "86400" } }), origin);
  }
  try {
    return withCors(await route(request, env, deps), origin);
  } catch (error) {
    if (error instanceof HttpError) return withCors(json({ error: error.message }, error.status, { "cache-control": "no-store" }), origin);
    console.error(error);
    return withCors(json({ error: "Something went wrong." }, 500, { "cache-control": "no-store" }), origin);
  }
}
