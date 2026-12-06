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
  /** OpenStreetMap's own API: the fallback when no Overpass server answers. */
  OSM_API_ORIGIN: string;
  UPSTREAM_USER_AGENT: string;
  REQUEST_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** What the handler needs from its surroundings, passed in so tests can stand in for the network and the cache. */
export interface Deps {
  fetch(input: string, init?: RequestInit): Promise<Response>;
  cache?: { match(key: string): Promise<Response | undefined>; put(key: string, response: Response): Promise<void> };
  /**
   * A store every Cloudflare location shares and that outlives the edge cache
   * (which is per location and may drop an entry at any time). A course
   * fetched once is then loaded from here everywhere.
   */
  store?: { get(key: string): Promise<string | null>; put(key: string, value: string, ttlSeconds: number): Promise<void> };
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
/** How long a course stays in the shared store. Layouts change rarely; this bounds how stale one can get. */
const COURSE_STORE_TTL_S = 90 * 86_400;
const UPSTREAM_TIMEOUT_MS = 20_000;
// Every Overpass server is asked at once, and a loaded one queues a request
// rather than refusing it, so none is waited on for long before the fallback.
const OVERPASS_TIMEOUT_MS = 6_000;
const MAX_COURSE_BYTES = 6_000_000;
/** A course's surroundings from the OpenStreetMap API: everything mapped in its bounding box. */
const MAX_AREA_BYTES = 40_000_000;
/** In square degrees. The largest resorts are a few thousandths; this only stops a mis-tagged giant. */
const MAX_COURSE_AREA = 0.02;
// Bump when the shape of a cached body changes.
const CACHE_VERSION = "v2";

class HttpError extends Error {
  /** `upstreamStatus` is what the map service answered, when the error comes from one. */
  constructor(readonly status: number, message: string, readonly upstreamStatus?: number) {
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

async function upstream(deps: Deps, env: Env, url: string, init: RequestInit = {}, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<Response> {
  let response: Response;
  try {
    response = await deps.fetch(url, { ...init, headers: { ...init.headers, "user-agent": env.UPSTREAM_USER_AGENT, accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new HttpError(503, BUSY);
  }
  // Both services answer 429 or 504 under load; anything else unexpected is theirs to explain, not ours to relay.
  if (!response.ok) throw new HttpError(response.status === 429 || response.status >= 500 ? 503 : 502, BUSY, response.status);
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
  // Nominatim's tag filter: only golf courses, matched on their name and on where they are.
  // A plain search for "Pebble Beach Golf Links" returns the restaurant of that name and nothing else.
  const results = await nominatim(deps, env, `[leisure=golf_course] ${query.replace(/[[\]]/g, " ")}`);
  if (results.length) return { results };
  // The filter can miss a course that a plain search finds by an alternative name.
  return { results: await nominatim(deps, env, query) };
}

interface OverpassElement {
  type?: unknown;
  id?: unknown;
  tags?: Record<string, unknown>;
  geometry?: unknown;
  members?: unknown;
}

const NOT_A_COURSE = "No golf course with that id was found.";
const TOO_LARGE = "That course's map data is too large to load.";

type CourseData = { elements: unknown[] };

/** A course's golf features from one Overpass server. Rejects if the server is unusable; throws 404 or 502 if the answer is final. */
async function fromOverpass(deps: Deps, env: Env, endpoint: string, type: "way" | "relation", id: string): Promise<CourseData> {
  // The course itself first, then everything tagged golf=* inside it, with geometry.
  const query = `[out:json][timeout:25];${type}(${id})->.course;.course out tags center;.course map_to_area->.a;nwr(area.a)[golf];out tags geom;`;
  const response = await upstream(deps, env, endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `data=${encodeURIComponent(query)}` }, OVERPASS_TIMEOUT_MS);
  const text = await response.text();
  if (text.length > MAX_COURSE_BYTES) throw new HttpError(502, TOO_LARGE);
  let parsed: { elements?: unknown };
  try {
    parsed = JSON.parse(text) as { elements?: unknown };
  } catch {
    // Overpass reports overload or a broken database as an HTML or XML page, sometimes with a 200 status.
    throw new HttpError(503, BUSY);
  }
  const elements = (Array.isArray(parsed.elements) ? parsed.elements : []) as OverpassElement[];
  // An empty answer is what a lagging or half-loaded mirror gives for an id it does not have: not an answer to trust.
  if (!elements.length) throw new HttpError(503, BUSY);
  // Only ever a golf course: this must not become a way to pull arbitrary areas out of Overpass.
  if (elements[0]?.tags?.leisure !== "golf_course") throw new HttpError(404, NOT_A_COURSE);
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

interface LatLon {
  lat: number;
  lon: number;
}

/** An element as the OpenStreetMap API returns it: ways list node ids, relations list members, nodes carry the coordinates. */
interface OsmElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  nodes?: number[];
  members?: { type?: string; ref?: number; role?: string }[];
}

async function osmJson(deps: Deps, env: Env, url: string): Promise<OsmElement[]> {
  const text = await (await upstream(deps, env, url)).text();
  if (text.length > MAX_AREA_BYTES) throw new HttpError(502, TOO_LARGE);
  let parsed: { elements?: unknown };
  try {
    parsed = JSON.parse(text) as { elements?: unknown };
  } catch {
    throw new HttpError(503, BUSY);
  }
  return (Array.isArray(parsed.elements) ? parsed.elements : []).filter((element): element is OsmElement => typeof element === "object" && element !== null);
}

/** Resolves ways to coordinates, from the nodes delivered beside them. */
function geometryReader(elements: OsmElement[]) {
  const nodes = new Map<number, LatLon>();
  const ways = new Map<number, OsmElement>();
  for (const element of elements) {
    if (element.type === "node" && element.id !== undefined && Number.isFinite(element.lat) && Number.isFinite(element.lon)) nodes.set(element.id, { lat: element.lat!, lon: element.lon! });
    else if (element.type === "way" && element.id !== undefined) ways.set(element.id, element);
  }
  const ofWay = (way: OsmElement | undefined): LatLon[] => (way?.nodes ?? []).flatMap((node) => nodes.get(node) ?? []);
  return { ofWay, way: (id: number | undefined) => (id === undefined ? undefined : ways.get(id)) };
}

/**
 * The same answer Overpass gives, built from OpenStreetMap's own API, which
 * is far more dependable but cannot filter: it returns everything mapped in a
 * bounding box. So this asks for the course's outline, then for its box, and
 * keeps the golf features that lie inside the outline. The box of a course
 * often holds the neighbouring courses' holes too.
 */
async function fromOsmApi(deps: Deps, env: Env, type: "way" | "relation", id: string): Promise<CourseData> {
  const own = await osmJson(deps, env, `${env.OSM_API_ORIGIN}/api/0.6/${type}/${id}/full.json`).catch((error: unknown) => {
    // 404: no such element. 410: it was deleted. Either way it is not a course, and not the service's fault.
    if (error instanceof HttpError && (error.upstreamStatus === 404 || error.upstreamStatus === 410)) throw new HttpError(404, NOT_A_COURSE);
    throw error;
  });
  const course = own.find((element) => element.type === type && element.id === Number(id));
  if (course?.tags?.leisure !== "golf_course") throw new HttpError(404, NOT_A_COURSE);

  const outline = geometryReader(own);
  const rings = type === "way" ? [outline.ofWay(course)] : (course.members ?? []).filter((member) => member.type === "way").map((member) => outline.ofWay(outline.way(member.ref)));
  // Every edge of the outline, outer and inner rings alike: an even-odd ray cast over them treats an inner ring as a hole.
  const edges = rings.flatMap((ring) => ring.slice(1).map((to, index) => [ring[index]!, to] as const));
  if (!edges.length) throw new HttpError(404, NOT_A_COURSE);
  const points = edges.flat();
  const box = { west: Math.min(...points.map((point) => point.lon)), south: Math.min(...points.map((point) => point.lat)), east: Math.max(...points.map((point) => point.lon)), north: Math.max(...points.map((point) => point.lat)) };
  if ((box.east - box.west) * (box.north - box.south) > MAX_COURSE_AREA) throw new HttpError(502, TOO_LARGE);

  const inside = (point: LatLon) => {
    let crossings = 0;
    for (const [a, b] of edges) {
      if ((a.lat > point.lat) !== (b.lat > point.lat) && point.lon < ((b.lon - a.lon) * (point.lat - a.lat)) / (b.lat - a.lat) + a.lon) crossings += 1;
    }
    return crossings % 2 === 1;
  };
  // A feature belongs to the course when most of it does: its two ends and its middle are sampled.
  const belongs = (geometry: LatLon[]) => geometry.length >= 2 && [geometry[0]!, geometry[geometry.length >> 1]!, geometry.at(-1)!].filter(inside).length >= 2;

  const area = await osmJson(deps, env, `${env.OSM_API_ORIGIN}/api/0.6/map.json?bbox=${box.west},${box.south},${box.east},${box.north}`);
  const around = geometryReader(area);
  const features = area.flatMap((element): unknown[] => {
    if (!element.tags?.golf) return [];
    if (element.type === "way") {
      const geometry = around.ofWay(element);
      return belongs(geometry) ? [{ type: "way", id: element.id, tags: element.tags, geometry }] : [];
    }
    if (element.type === "relation") {
      const members = (element.members ?? []).filter((member) => member.type === "way").map((member) => ({ role: member.role, geometry: around.ofWay(around.way(member.ref)) }));
      return members.some((member) => belongs(member.geometry)) ? [{ type: "relation", id: element.id, tags: element.tags, members }] : [];
    }
    return [];
  });
  return { elements: [{ type, id: course.id, tags: course.tags }, ...features] };
}

/**
 * A course's golf features. Every Overpass server is asked at once and the
 * first usable answer wins: the public servers are often overloaded or broken
 * one at a time, and waiting on each in turn made a failure take a minute.
 * When none answers, OpenStreetMap's own API does. It comes second because it
 * is meant for editors, and a read through it downloads the whole neighbourhood.
 */
async function course(deps: Deps, env: Env, type: "way" | "relation", id: string): Promise<CourseData> {
  const endpoints = env.OVERPASS_URLS.split(",").map((entry) => entry.trim()).filter(Boolean);
  try {
    return await Promise.any(endpoints.map((endpoint) => fromOverpass(deps, env, endpoint, type, id)));
  } catch (error) {
    // A server that answered "not a golf course" or "too large" has answered; only unusable servers lead to the fallback.
    const final = (error instanceof AggregateError ? (error.errors as unknown[]) : [error]).find((reason) => reason instanceof HttpError && reason.status !== 503);
    if (final) throw final;
  }
  return fromOsmApi(deps, env, type, id);
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

/**
 * Serves `load()` from a cache when it can. The edge cache is tried first: it
 * is fastest, but each Cloudflare location has its own. With `storeTtl` the
 * shared store is tried next, and a fresh answer is written to both.
 */
async function cached(deps: Deps, key: string, ttl: number, load: () => Promise<unknown>, storeTtl?: number): Promise<Response> {
  const cacheKey = `https://course-api.cache/${CACHE_VERSION}/${key}`;
  const storeKey = `${CACHE_VERSION}/${key}`;
  const hit = await deps.cache?.match(cacheKey);
  if (hit) return hit;

  const later = (work: Promise<unknown> | undefined) => {
    // A failed write only costs a refetch later; it must not fail the request that has its answer.
    const settled = work?.catch((error: unknown) => console.error(error));
    if (settled && deps.defer) deps.defer(settled);
    return deps.defer ? undefined : settled;
  };
  const toEdge = (body: string) => later(deps.cache?.put(cacheKey, new Response(body, { headers: { ...JSON_HEADERS, "cache-control": `public, max-age=${ttl}` } })));

  const kept = storeTtl ? await deps.store?.get(storeKey).catch(() => null) : null;
  if (kept) {
    await toEdge(kept);
    return new Response(kept, { headers: JSON_HEADERS });
  }
  const body = JSON.stringify(await load());
  await Promise.all([toEdge(body), storeTtl ? later(deps.store?.put(storeKey, body, storeTtl)) : undefined]);
  return new Response(body, { headers: JSON_HEADERS });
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
    response = await cached(deps, `course/${type}/${id}`, COURSE_TTL_S, () => course(deps, env, type, id), COURSE_STORE_TTL_S);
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
