/**
 * The course API: finds golf courses and returns their OpenStreetMap layout.
 *
 * It is a cached front for public map services, so the browser never talks to
 * them directly: Nominatim (search by name), Overpass (a course's `golf=*`
 * features) and, when no Overpass server answers, OpenStreetMap's own API.
 * A course is normally its outline (`leisure=golf_course`). One with holes
 * mapped but no outline is found by the place that carries its name, and is
 * then the run of holes around one of them.
 * It does not interpret the layout; the golf module's parser does, so a parser
 * fix needs no cache flush here.
 *
 * The services are free and run by volunteers. Much of this file exists so
 * that an anonymous caller cannot use this Worker to load them: what a request
 * may ask for is narrow, what is read back is capped, and both answers and
 * failures are remembered.
 */

export interface Env {
  ALLOWED_ORIGINS: string;
  ALLOWED_ORIGIN_SUFFIXES: string;
  NOMINATIM_ORIGIN: string;
  /** Overpass interpreter endpoints, comma-separated. All are asked at once; the first usable answer wins. */
  OVERPASS_URLS: string;
  /** OpenStreetMap's own API: the fallback when no Overpass server answers. */
  OSM_API_ORIGIN: string;
  UPSTREAM_USER_AGENT: string;
  /** The commit this version was deployed from. CI passes it to `wrangler deploy`; a deploy by hand has none. */
  DEPLOYMENT_COMMIT?: string;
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
  /**
   * "way/123" or "relation/123": the course's outline. Or "hole/123": one hole
   * of a course that has holes mapped but no outline, which stands for the
   * whole run of holes around it.
   */
  id: string;
  name: string;
  /** Where it is, to tell courses of the same name apart. */
  detail: string;
}

const SEARCH_TTL_S = 86_400;
const COURSE_TTL_S = 7 * 86_400;
const BROWSER_TTL_S = 3_600;
/** How long a course stays in the shared store. Layouts change rarely; this bounds how stale one can get. */
const COURSE_STORE_TTL_S = 90 * 86_400;
/** The same, for a course that came from the fallback: good enough to use, worth refetching sooner. */
const FALLBACK_STORE_TTL_S = 7 * 86_400;
/** A course with no golf features inside it may simply not be mapped yet, or the answer may have been cut short. */
const EMPTY_COURSE_TTL_S = 3_600;
/** How long "there is no such course" is remembered, so a wrong id costs the map services one round, not one per request. */
const NOT_FOUND_TTL_S = 86_400;
/** How long "the map services are down" is remembered. Short: long enough to stop a retry storm, not to outlast the outage. */
const BUSY_TTL_S = 60;
const UPSTREAM_TIMEOUT_MS = 20_000;
// Every Overpass server is asked at once, and a loaded one queues a request
// rather than refusing it, so none is waited on for long before the fallback.
const OVERPASS_TIMEOUT_MS = 6_000;
const MAX_COURSE_BYTES = 6_000_000;
/** A course's surroundings from the OpenStreetMap API: everything mapped in its bounding box. */
const MAX_AREA_BYTES = 25_000_000;
const MAX_SEARCH_BYTES = 2_000_000;
/** In square degrees. The largest resorts are a few thousandths; this only stops a mis-tagged giant. */
const MAX_COURSE_AREA = 0.02;
/** A search whose look for courses without an outline could not be finished is kept only this long. */
const PARTIAL_SEARCH_TTL_S = 300;
/**
 * A place is looked in for unmapped courses only if its box is at most this
 * large, in square degrees: a housing estate or a resort, not a town.
 */
const MAX_PROBE_AREA = 0.004;
/** How many places one search looks in, and how many holes it reads back. */
const MAX_PROBES = 3;
const MAX_PROBE_HOLES = 150;
/**
 * A course with no outline is the run of holes around one of them: holes
 * whose lines come within `LINK_M` of each other, and the features within
 * `FEATURE_M` of those lines. Next tees are rarely 100 m from the last green;
 * the course next door is usually further than this. `AROUND_M` is how far
 * from the first hole anything is fetched at all.
 */
const LINK_M = 300;
const FEATURE_M = 150;
const AROUND_M = 2_500;
// Bump when the shape of a cached body changes.
const CACHE_VERSION = "v6";

class HttpError extends Error {
  /**
   * `upstreamStatus` is what the map service answered, when the error comes from one.
   * `final` marks an answer about the request itself ("that is not a golf course"),
   * which no other server would answer differently. Everything else is one
   * server's trouble, and the next source should be tried.
   */
  constructor(readonly status: number, message: string, readonly upstreamStatus?: number, readonly final = false) {
    super(message);
  }
}

const BUSY = "The map data service is busy. Please try again in a minute.";

/**
 * On every JSON answer. The static site gets the same two from its `_headers`
 * file (scripts/write-static-headers.mjs), which does not apply to what this
 * code returns. No-sniff stops a browser treating course data as anything but
 * JSON; the referrer policy matches the site's.
 */
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

function allowedOrigin(request: Request, env: Env): string | undefined {
  const origin = request.headers.get("origin");
  if (!origin) return undefined;
  const list = (value: string) => value.split(",").map((entry) => entry.trim()).filter(Boolean);
  if (list(env.ALLOWED_ORIGINS).includes(origin)) return origin;
  let host: string;
  try {
    const url = new URL(origin);
    // https on its default port only: a suffix names a site's public hosts, not whatever else
    // listens on them. The header must also be exactly an origin, as a browser sends it, so
    // nothing with a path, credentials or a spelled-out ":443" slips past the host test.
    if (url.protocol !== "https:" || url.port !== "" || url.origin !== origin) return undefined;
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

async function upstream(deps: Deps, env: Env, url: string, init: RequestInit = {}, timeoutMs = UPSTREAM_TIMEOUT_MS, cancel?: AbortSignal): Promise<Response> {
  let response: Response;
  try {
    const signal = cancel ? AbortSignal.any([AbortSignal.timeout(timeoutMs), cancel]) : AbortSignal.timeout(timeoutMs);
    response = await deps.fetch(url, { ...init, headers: { ...init.headers, "user-agent": env.UPSTREAM_USER_AGENT, accept: "application/json" }, signal });
  } catch {
    throw new HttpError(503, BUSY);
  }
  // Both services answer 429 or 504 under load; anything else unexpected is theirs to explain, not ours to relay.
  if (!response.ok) throw new HttpError(response.status === 429 || response.status >= 500 ? 503 : 502, BUSY, response.status);
  return response;
}

/**
 * A response body as text, read no further than `limit` bytes. A body larger
 * than that is abandoned mid-stream rather than buffered: a caller must not be
 * able to make this Worker pull tens of megabytes out of a volunteer-run server.
 */
async function readCapped(response: Response, limit: number, tooLarge: HttpError): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error === tooLarge) throw error;
    // The connection dropped or timed out part-way through the body.
    throw new HttpError(503, BUSY);
  }
  return text + decoder.decode();
}

/** JSON from a map service. A body that is not JSON is a server in trouble, however it labelled the response. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(503, BUSY);
  }
}

interface LatLon {
  lat: number;
  lon: number;
}

const isLatLon = (value: unknown): value is LatLon => typeof value === "object" && value !== null && Number.isFinite((value as LatLon).lat) && Number.isFinite((value as LatLon).lon);

interface NominatimPlace {
  osm_type?: unknown;
  osm_id?: unknown;
  category?: unknown;
  type?: unknown;
  name?: unknown;
  display_name?: unknown;
  /** South, north, west, east, as text. */
  boundingbox?: unknown;
}

async function nominatim(deps: Deps, env: Env, query: string): Promise<NominatimPlace[]> {
  const url = `${env.NOMINATIM_ORIGIN}/search?format=jsonv2&limit=20&q=${encodeURIComponent(query)}`;
  const places = parseJson(await readCapped(await upstream(deps, env, url, { headers: { "accept-language": "en" } }), MAX_SEARCH_BYTES, new HttpError(503, BUSY)));
  // A rate-limit or error page is not "no results": saying so would be cached as the answer for a day.
  if (!Array.isArray(places)) throw new HttpError(503, BUSY);
  return (places as unknown[]).filter((place): place is NominatimPlace => typeof place === "object" && place !== null);
}

/** A place's name, and the rest of its address to tell it from others of that name. */
function label(place: NominatimPlace): { name: string; detail: string } | undefined {
  const [first, ...rest] = (typeof place.display_name === "string" ? place.display_name : "").split(",").map((part) => part.trim());
  const name = typeof place.name === "string" && place.name ? place.name : first;
  return name ? { name, detail: rest.join(", ").slice(0, 120) } : undefined;
}

const isCourse = (place: NominatimPlace) => place.category === "leisure" && place.type === "golf_course";

function courses(places: NominatimPlace[]): CourseResult[] {
  return places.flatMap((place): CourseResult[] => {
    if (!isCourse(place)) return [];
    // A course mapped as a single point has no area to look for holes in.
    if (place.osm_type !== "way" && place.osm_type !== "relation") return [];
    if (typeof place.osm_id !== "number" || !Number.isSafeInteger(place.osm_id) || place.osm_id <= 0) return [];
    const named = label(place);
    return named ? [{ id: `${place.osm_type}/${place.osm_id}`, ...named }] : [];
  });
}

/** The words of a name that tell one course from another: not "golf", "club" or "the". */
const COMMON_WORDS = new Set(["golf", "club", "course", "courses", "links", "country", "resort", "the", "and", "at", "of"]);
const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 2 && !COMMON_WORDS.has(word));
/**
 * Whether a name answers a search: it has every telling word of it. One shared
 * word is not enough: "The Club at Flying Horse" is not "Flying Horse North",
 * and taking it for an answer hid the course that was asked for. A search with
 * no telling word is answered by anything.
 */
function answers(query: string, name: string): boolean {
  const named = new Set(words(name));
  return words(query).every((word) => named.has(word));
}

interface Box {
  south: number;
  west: number;
  north: number;
  east: number;
}

function boxOf(place: NominatimPlace): Box | undefined {
  if (!Array.isArray(place.boundingbox) || place.boundingbox.length !== 4) return undefined;
  const [south, north, west, east] = (place.boundingbox as unknown[]).map((value) => Number(value));
  if (![south, north, west, east].every(Number.isFinite) || south! >= north! || west! >= east!) return undefined;
  return { south: south!, west: west!, north: north!, east: east! };
}

/** Metres between two points, near enough for telling one course from the next. */
function metres(a: LatLon, b: LatLon): number {
  const east = (a.lon - b.lon) * 111_320 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const north = (a.lat - b.lat) * 110_540;
  return Math.hypot(east, north);
}

/** One Overpass query, sent to every server at once; the first usable answer wins. Rejects when none gives one. */
async function overpass(deps: Deps, env: Env, query: string, limit: number): Promise<OverpassElement[]> {
  const endpoints = env.OVERPASS_URLS.split(",").map((entry) => entry.trim()).filter(Boolean);
  const race = new AbortController();
  try {
    return await Promise.any(endpoints.map(async (endpoint) => {
      const response = await upstream(deps, env, endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `data=${encodeURIComponent(query)}` }, OVERPASS_TIMEOUT_MS, race.signal);
      // Overpass reports overload or a broken database as an HTML or XML page, sometimes with a 200 status.
      const parsed = parseJson(await readCapped(response, limit, new HttpError(502, TOO_LARGE, undefined, true))) as { elements?: unknown; remark?: unknown };
      // A query that ran out of time or memory still answers 200, with what it had so far and a remark saying so.
      if (typeof parsed.remark === "string" && /error|timed out|memory/i.test(parsed.remark)) throw new HttpError(503, BUSY);
      return (Array.isArray(parsed.elements) ? parsed.elements : []).filter((element): element is OverpassElement => typeof element === "object" && element !== null);
    }));
  } catch (error) {
    throw (error instanceof AggregateError ? (error.errors as unknown[]) : [error]).find((reason) => reason instanceof HttpError && reason.final) ?? new HttpError(503, BUSY);
  } finally {
    race.abort();
  }
}

/**
 * Courses that have holes mapped but no outline, which a search for golf
 * courses cannot find: there is nothing tagged as one. Their name is usually
 * on something else, a housing estate or a resort. So each small place the
 * name search found is looked in for hole lines, and where there are some,
 * the place is offered as a course, known by one of its holes.
 */
async function unmapped(deps: Deps, env: Env, query: string, places: NominatimPlace[]): Promise<CourseResult[]> {
  const candidates = places.flatMap((place) => {
    const box = boxOf(place);
    const named = label(place);
    if (isCourse(place) || !box || !named || !answers(query, named.name)) return [];
    return (box.north - box.south) * (box.east - box.west) <= MAX_PROBE_AREA ? [{ box, ...named }] : [];
  }).slice(0, MAX_PROBES);
  if (!candidates.length) return [];

  const boxes = candidates.map(({ box }) => `way[golf=hole](${[box.south, box.west, box.north, box.east].map((degrees) => degrees.toFixed(7)).join(",")});`).join("");
  const holes = await overpass(deps, env, `[out:json][timeout:10];(${boxes});out tags center ${MAX_PROBE_HOLES};`, MAX_SEARCH_BYTES).then(
    (found) => found.flatMap((element) => {
      const centre = (element as { center?: unknown }).center;
      return element.type === "way" && typeof element.id === "number" && Number.isSafeInteger(element.id) && element.id > 0 && isLatLon(centre) ? [{ id: element.id, ref: element.tags?.ref, centre }] : [];
    }),
    // No Overpass server answered. OpenStreetMap's own API can say what is in a box, at the price of
    // downloading all of it, so only the likeliest place is looked in.
    async () => {
      const { box } = candidates[0]!;
      const area = await osmJson(deps, env, `${env.OSM_API_ORIGIN}/api/0.6/map.json?bbox=${[box.west, box.south, box.east, box.north].map((degrees) => degrees.toFixed(7)).join(",")}`);
      const shapes = geometryReader(area);
      return area.flatMap((element) => {
        const line = element.type === "way" && element.tags?.golf === "hole" && element.id !== undefined ? shapes.ofWay(element) : [];
        return line.length >= 2 ? [{ id: element.id!, ref: element.tags?.ref as unknown, centre: line[line.length >> 1]! }] : [];
      }).slice(0, MAX_PROBE_HOLES);
    },
  );

  const results: CourseResult[] = [];
  const taken = new Set<number>();
  for (const { box, name, detail } of candidates) {
    const within = holes.filter((hole) => !taken.has(hole.id) && hole.centre.lat >= box.south && hole.centre.lat <= box.north && hole.centre.lon >= box.west && hole.centre.lon <= box.east);
    if (!within.length) continue;
    // The course is known by its first hole, or failing a number by its oldest: the same search then always gives the same id.
    const first = within.find((hole) => hole.ref === "1") ?? within.reduce((lowest, hole) => (hole.id < lowest.id ? hole : lowest));
    // One course to a place: the holes that chain from that one. Any others in the box belong to a neighbour with no name to give them.
    const chain = [first];
    for (let grown = true; grown; ) {
      grown = false;
      for (const hole of within) {
        // Centre to centre, so further than line to line: two holes of 500 m side by side are that far apart end to end.
        if (!chain.includes(hole) && chain.some((linked) => metres(linked.centre, hole.centre) <= 2 * LINK_M)) {
          chain.push(hole);
          grown = true;
        }
      }
    }
    for (const hole of chain) taken.add(hole.id);
    results.push({ id: `hole/${first.id}`, name, detail });
  }
  return results;
}

async function search(deps: Deps, env: Env, query: string): Promise<{ results: CourseResult[]; complete: boolean }> {
  // Nominatim's tag filter: only golf courses, matched on their name and on where they are.
  // A plain search for "Pebble Beach Golf Links" returns the restaurant of that name and nothing else.
  const filtered = courses(await nominatim(deps, env, `[leisure=golf_course] ${query.replace(/[[\]]/g, " ")}`));
  // Done, if one of them is what was asked for. The filter also answers a name it does not know with
  // whatever courses it likes, so results alone do not mean the course was found.
  if (filtered.some((result) => answers(query, result.name))) return { results: filtered, complete: true };

  // The filter can miss a course that a plain search finds by an alternative name. And a plain search
  // finds the places that a course without an outline may lie in.
  const places = await nominatim(deps, env, query);
  const plain = courses(places);
  let complete = true;
  const hidden = await unmapped(deps, env, query, places).catch((error: unknown) => {
    // The map services being busy must not hide the courses that were found; but the answer is then not one to keep for a day.
    if (!(error instanceof HttpError)) throw error;
    complete = false;
    return [] as CourseResult[];
  });
  const seen = new Set<string>();
  const results = [...plain, ...hidden, ...filtered].filter((result) => !seen.has(result.id) && seen.add(result.id));
  if (!results.length && !complete) throw new HttpError(503, BUSY);
  return { results, complete };
}

interface OverpassElement {
  type?: unknown;
  id?: unknown;
  lat?: unknown;
  lon?: unknown;
  tags?: Record<string, unknown>;
  geometry?: unknown;
  members?: unknown;
}

/**
 * What stands round a course and is no golf feature: woods and single trees.
 * The golf module draws its trees where these are. Woods are taken only as
 * ways: a forest mapped as a relation may be a national park, megabytes of it.
 */
const isWood = (element: { type?: unknown; tags?: Record<string, unknown> | undefined }) => element.type === "way" && (element.tags?.natural === "wood" || element.tags?.landuse === "forest");
const isTree = (element: { type?: unknown; tags?: Record<string, unknown> | undefined }) => element.type === "node" && element.tags?.natural === "tree";
/** How far from a hole's line a wood or a single tree is still fetched, in metres, where a course has no outline to fetch inside. */
const WOODS_M = 500;
const TREES_M = 150;

const NOT_A_COURSE = "No golf course with that id was found.";
const TOO_LARGE = "That course's map data is too large to load.";

type CourseData = { elements: unknown[] };

/** A course's golf features from one Overpass server. Rejects when the server gives nothing usable. */
async function fromOverpass(deps: Deps, env: Env, endpoint: string, type: "way" | "relation", id: string, cancel: AbortSignal): Promise<CourseData> {
  // The element only if it is a golf course, then everything tagged golf=* inside it, with geometry.
  // The tag test is in the query, so an id that is a country or a forest costs the server a lookup, not a search of its area.
  // `out geom`, not `out tags geom`: the shorter form leaves a relation's members out, and with them the
  // outline of every fairway, green or bunker mapped as a multipolygon. Links courses map most fairways that way.
  // With them the woods and single trees inside it, which are small beside the golf features.
  const query = `[out:json][timeout:25];${type}(${id})[leisure=golf_course]->.course;.course out tags center;.course map_to_area->.a;(nwr(area.a)[golf];way(area.a)[natural=wood];way(area.a)[landuse=forest];node(area.a)[natural=tree];);out geom;`;
  const response = await upstream(deps, env, endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `data=${encodeURIComponent(query)}` }, OVERPASS_TIMEOUT_MS, cancel);
  // Overpass reports overload or a broken database as an HTML or XML page, sometimes with a 200 status.
  const parsed = parseJson(await readCapped(response, MAX_COURSE_BYTES, new HttpError(502, TOO_LARGE, undefined, true))) as { elements?: unknown; remark?: unknown };
  // A query that ran out of time or memory still answers 200, with what it had so far and a remark saying so.
  if (typeof parsed.remark === "string" && /error|timed out|memory/i.test(parsed.remark)) throw new HttpError(503, BUSY);
  const elements = (Array.isArray(parsed.elements) ? parsed.elements : []) as OverpassElement[];
  // Nothing back means "no golf course with that id here", which a lagging mirror also says of a course
  // it has not caught up with. OpenStreetMap's own API is the one that knows, so this is not a final answer.
  if (elements[0]?.tags?.leisure !== "golf_course") throw new HttpError(503, BUSY);
  return {
    elements: elements.map((element) => ({
      type: element.type,
      id: element.id,
      tags: element.tags,
      ...(isTree(element) ? { lat: element.lat, lon: element.lon } : {}),
      ...(element.geometry ? { geometry: element.geometry } : {}),
      ...(Array.isArray(element.members) ? { members: (element.members as { role?: unknown; geometry?: unknown }[]).map((member) => ({ role: member.role, geometry: member.geometry })) } : {}),
    })),
  };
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
  const parsed = parseJson(await readCapped(await upstream(deps, env, url), MAX_AREA_BYTES, new HttpError(502, TOO_LARGE, undefined, true))) as { elements?: unknown };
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
  const notACourse = () => new HttpError(404, NOT_A_COURSE, undefined, true);
  // The element alone first: a few hundred bytes that say whether it is a golf course. Only then its
  // full outline, which for an id that is really a country would be the whole border.
  const [self] = await osmJson(deps, env, `${env.OSM_API_ORIGIN}/api/0.6/${type}/${id}.json`).catch((error: unknown) => {
    // 404: no such element. 410: it was deleted. Either way it is not a course, and not the service's fault.
    if (error instanceof HttpError && (error.upstreamStatus === 404 || error.upstreamStatus === 410)) throw notACourse();
    throw error;
  });
  if (self?.tags?.leisure !== "golf_course") throw notACourse();
  const own = await osmJson(deps, env, `${env.OSM_API_ORIGIN}/api/0.6/${type}/${id}/full.json`);
  const course = own.find((element) => element.type === type && element.id === Number(id)) ?? self;

  const outline = geometryReader(own);
  const rings = type === "way" ? [outline.ofWay(course)] : (course.members ?? []).filter((member) => member.type === "way").map((member) => outline.ofWay(outline.way(member.ref)));
  // Every edge of the outline, outer and inner rings alike: an even-odd ray cast over them treats an inner ring as a hole.
  const edges = rings.flatMap((ring) => ring.slice(1).map((to, index) => [ring[index]!, to] as const));
  if (!edges.length) throw notACourse();
  const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const point of edges.flat()) {
    box.west = Math.min(box.west, point.lon);
    box.east = Math.max(box.east, point.lon);
    box.south = Math.min(box.south, point.lat);
    box.north = Math.max(box.north, point.lat);
  }
  if ((box.east - box.west) * (box.north - box.south) > MAX_COURSE_AREA) throw new HttpError(502, TOO_LARGE, undefined, true);

  const inside = (point: LatLon) => {
    let crossings = 0;
    for (const [a, b] of edges) {
      if ((a.lat > point.lat) !== (b.lat > point.lat) && point.lon < ((b.lon - a.lon) * (point.lat - a.lat)) / (b.lat - a.lat) + a.lon) crossings += 1;
    }
    return crossings % 2 === 1;
  };
  // A feature belongs to the course when most of it does: its two ends and its middle are sampled.
  const belongs = (geometry: LatLon[]) => geometry.length >= 2 && [geometry[0]!, geometry[geometry.length >> 1]!, geometry.at(-1)!].filter(inside).length >= 2;

  const area = await osmJson(deps, env, `${env.OSM_API_ORIGIN}/api/0.6/map.json?bbox=${[box.west, box.south, box.east, box.north].map((degrees) => degrees.toFixed(7)).join(",")}`);
  const around = geometryReader(area);
  const features = area.flatMap((element): unknown[] => {
    if (isTree(element)) {
      const at = { lat: element.lat, lon: element.lon };
      return isLatLon(at) && inside(at) ? [{ type: "node", id: element.id, tags: element.tags, ...at }] : [];
    }
    if (isWood(element)) {
      // A wood counts when any of it is inside: the trees along a boundary are mapped as one wood with those beyond it.
      const geometry = around.ofWay(element);
      return geometry.some(inside) ? [{ type: "way", id: element.id, tags: element.tags, geometry }] : [];
    }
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

/** A golf feature with its shape, as both sources deliver it to the parser. */
interface Feature {
  type: unknown;
  id: unknown;
  /** A single tree's place. Other points, a pin for one, have no shape to read and are left out. */
  lat?: number;
  lon?: number;
  tags?: Record<string, unknown>;
  geometry?: LatLon[];
  members?: { role?: unknown; geometry?: LatLon[] }[];
}

const points = (feature: Feature): LatLon[] => [...(feature.geometry ?? []), ...(feature.members ?? []).flatMap((member) => member.geometry ?? [])].filter(isLatLon);

/** How near a set of points comes to a line, in metres. */
function reach(from: LatLon[], line: LatLon[]): number {
  let nearest = Infinity;
  for (const point of from) {
    for (let index = 1; index < line.length; index += 1) {
      const a = line[index - 1]!;
      const b = line[index]!;
      // On a plane through the point: fine over the few hundred metres that matter here.
      const scale = 111_320 * Math.cos(point.lat * (Math.PI / 180));
      const [ax, ay, bx, by] = [(a.lon - point.lon) * scale, (a.lat - point.lat) * 110_540, (b.lon - point.lon) * scale, (b.lat - point.lat) * 110_540];
      const lengthSquared = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, -(ax * (bx - ax) + ay * (by - ay)) / lengthSquared));
      nearest = Math.min(nearest, Math.hypot(ax + t * (bx - ax), ay + t * (by - ay)));
    }
  }
  return nearest;
}

/**
 * The course a hole belongs to, where no outline says: the holes that chain
 * from it, each within `LINK_M` of one already taken, and the features beside
 * them. The first element stands for the course, as an outline would.
 */
function courseAround(seed: number, features: Feature[]): CourseData {
  const holes = features.filter((feature) => feature.type === "way" && feature.tags?.golf === "hole" && (feature.geometry?.length ?? 0) >= 2);
  const first = holes.find((hole) => hole.id === seed);
  if (!first) throw new HttpError(404, NOT_A_COURSE, undefined, true);
  const chain = [first];
  for (let grown = true; grown; ) {
    grown = false;
    for (const hole of holes) {
      if (chain.includes(hole)) continue;
      if (chain.some((linked) => Math.min(reach(hole.geometry!, linked.geometry!), reach(linked.geometry!, hole.geometry!)) <= LINK_M)) {
        chain.push(hole);
        grown = true;
      }
    }
  }
  const beside = features.filter((feature) => {
    if (holes.includes(feature)) return false;
    if (isTree(feature)) return isLatLon(feature) && chain.some((hole) => reach([feature], hole.geometry!) <= TREES_M);
    const shape = points(feature);
    if (isWood(feature)) return shape.length >= 2 && chain.some((hole) => Math.min(reach(shape, hole.geometry!), reach(hole.geometry!, shape)) <= WOODS_M);
    return typeof feature.tags?.golf === "string" && shape.length >= 2 && chain.some((hole) => reach(shape, hole.geometry!) <= FEATURE_M);
  });
  return { elements: [{ type: "holes", id: seed, tags: {} }, ...chain, ...beside] };
}

/** The golf features around a hole from Overpass, then cut down to that hole's course. */
async function holeFromOverpass(deps: Deps, env: Env, id: string): Promise<CourseData> {
  // The way only if it is a hole, then everything tagged golf=* near it. The tag test is in the query, so
  // an id that is a motorway costs the server a lookup and nothing more.
  // Then the woods and single trees beside the holes found: not all within `AROUND_M`, which in a town is every street tree.
  const elements = await overpass(
    deps,
    env,
    `[out:json][timeout:25];way(${id})[golf=hole]->.hole;.hole out tags;nwr(around.hole:${AROUND_M})[golf]->.golf;way.golf[golf=hole]->.holes;(.golf;way(around.holes:${WOODS_M})[natural=wood];way(around.holes:${WOODS_M})[landuse=forest];node(around.holes:${TREES_M})[natural=tree];);out geom;`,
    MAX_COURSE_BYTES,
  );
  // Nothing back means "no hole with that id here", which a lagging mirror also says. OpenStreetMap's own API is the one that knows.
  if (elements[0]?.tags?.golf !== "hole") throw new HttpError(503, BUSY);
  return courseAround(Number(id), elements.slice(1).map((element) => ({
    type: element.type,
    id: element.id,
    tags: element.tags,
    ...(isTree(element) && isLatLon(element) ? { lat: element.lat, lon: element.lon } : {}),
    ...(Array.isArray(element.geometry) ? { geometry: (element.geometry as unknown[]).filter(isLatLon) } : {}),
    ...(Array.isArray(element.members) ? { members: (element.members as { role?: unknown; geometry?: unknown }[]).map((member) => ({ role: member.role, geometry: Array.isArray(member.geometry) ? (member.geometry as unknown[]).filter(isLatLon) : [] })) } : {}),
  })));
}

/** The same from OpenStreetMap's own API: the hole, then everything mapped in a box round it. */
async function holeFromOsmApi(deps: Deps, env: Env, id: string): Promise<CourseData> {
  const notACourse = () => new HttpError(404, NOT_A_COURSE, undefined, true);
  const [self] = await osmJson(deps, env, `${env.OSM_API_ORIGIN}/api/0.6/way/${id}.json`).catch((error: unknown) => {
    if (error instanceof HttpError && (error.upstreamStatus === 404 || error.upstreamStatus === 410)) throw notACourse();
    throw error;
  });
  if (self?.tags?.golf !== "hole") throw notACourse();
  const own = await osmJson(deps, env, `${env.OSM_API_ORIGIN}/api/0.6/way/${id}/full.json`);
  const line = geometryReader(own).ofWay(own.find((element) => element.type === "way" && element.id === Number(id)));
  if (line.length < 2) throw notACourse();
  const north = AROUND_M / 110_540;
  const east = AROUND_M / (111_320 * Math.cos(line[0]!.lat * (Math.PI / 180)));
  const box = { west: Math.min(...line.map((point) => point.lon)) - east, south: Math.min(...line.map((point) => point.lat)) - north, east: Math.max(...line.map((point) => point.lon)) + east, north: Math.max(...line.map((point) => point.lat)) + north };
  // A hole line a degree long is not a hole.
  if ((box.east - box.west) * (box.north - box.south) > MAX_COURSE_AREA) throw new HttpError(502, TOO_LARGE, undefined, true);

  const area = await osmJson(deps, env, `${env.OSM_API_ORIGIN}/api/0.6/map.json?bbox=${[box.west, box.south, box.east, box.north].map((degrees) => degrees.toFixed(7)).join(",")}`);
  const around = geometryReader(area);
  return courseAround(Number(id), area.flatMap((element): Feature[] => {
    if (isTree(element)) {
      const at = { lat: element.lat, lon: element.lon };
      return isLatLon(at) ? [{ type: "node", id: element.id, tags: element.tags, ...at }] : [];
    }
    if (isWood(element)) return [{ type: "way", id: element.id, tags: element.tags, geometry: around.ofWay(element) }];
    if (!element.tags?.golf) return [];
    if (element.type === "way") return [{ type: "way", id: element.id, tags: element.tags, geometry: around.ofWay(element) }];
    if (element.type === "relation") return [{ type: "relation", id: element.id, tags: element.tags, members: (element.members ?? []).filter((member) => member.type === "way").map((member) => ({ role: member.role, geometry: around.ofWay(around.way(member.ref)) })) }];
    return [];
  }));
}

/**
 * A course's golf features, and where they came from. Every Overpass server
 * is asked at once and the first usable answer wins: the public servers are
 * often overloaded or broken one at a time, and waiting on each in turn made
 * a failure take a minute. The losers are cancelled. When none answers,
 * OpenStreetMap's own API does. It comes second because it is meant for
 * editors, and a read through it downloads the whole neighbourhood.
 */
async function course(deps: Deps, env: Env, type: "way" | "relation" | "hole", id: string): Promise<{ data: CourseData; source: "overpass" | "osm" }> {
  if (type === "hole") {
    try {
      return { data: await holeFromOverpass(deps, env, id), source: "overpass" };
    } catch (error) {
      if (error instanceof HttpError && error.final) throw error;
    }
    return { data: await holeFromOsmApi(deps, env, id), source: "osm" };
  }
  const endpoints = env.OVERPASS_URLS.split(",").map((entry) => entry.trim()).filter(Boolean);
  const race = new AbortController();
  try {
    return { data: await Promise.any(endpoints.map((endpoint) => fromOverpass(deps, env, endpoint, type, id, race.signal))), source: "overpass" };
  } catch (error) {
    // Only an answer about the request itself stops here. A server that refused, blocked us or
    // sent rubbish is that server's trouble, whatever status it used, and leads to the fallback.
    const final = (error instanceof AggregateError ? (error.errors as unknown[]) : [error]).find((reason) => reason instanceof HttpError && reason.final);
    if (final) throw final;
  } finally {
    race.abort();
  }
  return { data: await fromOsmApi(deps, env, type, id), source: "osm" };
}

/** How long to keep a fetched course, by how much it can be trusted. */
function coursePolicy(fetched: { data: CourseData; source: "overpass" | "osm" }): Kept {
  // The first element is the course itself. With nothing else, do not let "no holes" stand for three months.
  if (fetched.data.elements.length <= 1) return { value: fetched.data, edgeTtl: EMPTY_COURSE_TTL_S };
  return { value: fetched.data, edgeTtl: COURSE_TTL_S, storeTtl: fetched.source === "overpass" ? COURSE_STORE_TTL_S : FALLBACK_STORE_TTL_S };
}

/** An answer, and how long each cache may keep it. Without `storeTtl` it stays out of the shared store. */
interface Kept {
  value: unknown;
  edgeTtl: number;
  storeTtl?: number;
}

/** Marks an edge-cache entry that remembers a failure, so the failure is replayed instead of repeated. */
const FAILURE_HEADER = "x-course-api-failure";

/**
 * Work under way in this isolate, by cache key. Two people opening the same
 * uncached course at the same moment would otherwise each send the map
 * services the full round of calls: the caches only help the second once the
 * first has finished. The promise carries the body as text, because a
 * `Response` can be read once and every caller needs its own.
 */
const inFlight = new Map<string, { started: number; work: Promise<string> }>();
/**
 * How long an entry may be joined. The work belongs to the request that
 * started it, and the runtime may drop that request (its client went away)
 * without the promise ever settling. Past this age a newcomer starts over
 * instead of waiting on it, so one abandoned request cannot block a course
 * for the life of the isolate.
 */
const IN_FLIGHT_MAX_AGE_MS = 30_000;

/**
 * Serves `load()` from a cache when it can. The edge cache is tried first: it
 * is fastest, but each Cloudflare location has its own. With `shared` the
 * store every location shares is tried next. A fresh answer is written to
 * each for as long as `load` says. With `rememberFailures`, "no such course"
 * and "the services are down" are kept at the edge too, briefly, so that a
 * request which costs several upstream calls cannot be repeated at will.
 * Requests that miss the edge cache while the same key is being fetched wait
 * for that fetch and share its answer or its failure.
 */
async function cached(deps: Deps, key: string, load: () => Promise<Kept>, options: { shared?: boolean; rememberFailures?: boolean } = {}): Promise<Response> {
  const cacheKey = `https://course-api.cache/${CACHE_VERSION}/${key}`;
  const storeKey = `${CACHE_VERSION}/${key}`;
  const hit = await deps.cache?.match(cacheKey);
  if (hit) {
    const failure = Number(hit.headers.get(FAILURE_HEADER));
    if (!failure) return hit;
    throw new HttpError(failure, ((await hit.json()) as { error: string }).error);
  }

  const later = (work: Promise<unknown> | undefined) => {
    // A failed write only costs a refetch later; it must not fail the request that has its answer.
    const settled = work?.catch((error: unknown) => console.error(error));
    if (settled && deps.defer) deps.defer(settled);
    return deps.defer ? undefined : settled;
  };
  const toEdge = (body: string, ttl: number, extra: Record<string, string> = {}) => later(deps.cache?.put(cacheKey, new Response(body, { headers: { ...JSON_HEADERS, ...extra, "cache-control": `public, max-age=${ttl}` } })));

  const fill = async (): Promise<string> => {
    const kept = options.shared ? await deps.store?.get(storeKey).catch(() => null) : null;
    if (kept) {
      await toEdge(kept, COURSE_TTL_S);
      return kept;
    }
    let fresh: Kept;
    try {
      fresh = await load();
    } catch (error) {
      if (options.rememberFailures && error instanceof HttpError) {
        const ttl = error.final && error.status === 404 ? NOT_FOUND_TTL_S : error.status === 503 ? BUSY_TTL_S : 0;
        if (ttl) await toEdge(JSON.stringify({ error: error.message }), ttl, { [FAILURE_HEADER]: String(error.status) });
      }
      throw error;
    }
    const body = JSON.stringify(fresh.value);
    await Promise.all([toEdge(body, fresh.edgeTtl), options.shared && fresh.storeTtl ? later(deps.store?.put(storeKey, body, fresh.storeTtl)) : undefined]);
    return body;
  };

  let pending = inFlight.get(cacheKey);
  if (!pending || Date.now() - pending.started > IN_FLIGHT_MAX_AGE_MS) {
    const entry = { started: Date.now(), work: fill() };
    pending = entry;
    inFlight.set(cacheKey, entry);
    // Removed when it settles, unless a newer attempt has taken the place of one that outstayed its welcome.
    const done = entry.work.catch(() => undefined).finally(() => {
      if (inFlight.get(cacheKey) === entry) inFlight.delete(cacheKey);
    });
    // Others may be waiting on this by now: let it finish even if the caller who started it has gone.
    deps.defer?.(done);
  }
  return new Response(await pending.work, { headers: JSON_HEADERS });
}

/** The key one client is limited under. An IPv6 customer holds a whole /64, so the limit goes on that, not on one address of it. */
function clientKey(request: Request): string {
  const address = request.headers.get("cf-connecting-ip") ?? "unknown";
  return address.includes(":") ? address.split(":").slice(0, 4).join(":") : address;
}

async function route(request: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  // With the commit it was deployed from, when the deploy named one: how CI knows the new version is the one answering.
  if (url.pathname === "/health") return json({ ok: true, ...(env.DEPLOYMENT_COMMIT ? { commit: env.DEPLOYMENT_COMMIT } : {}) }, 200, { "cache-control": "no-store" });
  if (request.method !== "GET") throw new HttpError(405, "Only GET is supported.");

  if (env.REQUEST_LIMITER) {
    const { success } = await env.REQUEST_LIMITER.limit({ key: clientKey(request) });
    if (!success) throw new HttpError(429, "Too many requests. Please wait a minute.");
  }

  let response: Response | undefined;
  if (url.pathname === "/v1/courses/search") {
    const query = (url.searchParams.get("q") ?? "").trim().replace(/\s+/g, " ");
    if (query.length < 3 || query.length > 80) throw new HttpError(400, "Search for a course by name, using 3 to 80 characters.");
    response = await cached(deps, `search/${encodeURIComponent(query.toLowerCase())}`, async () => {
      const { results, complete } = await search(deps, env, query);
      return { value: { results }, edgeTtl: complete ? SEARCH_TTL_S : PARTIAL_SEARCH_TTL_S };
    });
  }
  // No leading zeros: "42" and "042" are one course and must be one cache entry.
  const match = /^\/v1\/courses\/(way|relation|hole)\/([1-9]\d{0,11})$/.exec(url.pathname);
  if (match) {
    const [, type, id] = match as unknown as [string, "way" | "relation" | "hole", string];
    response = await cached(deps, `course/${type}/${id}`, async () => coursePolicy(await course(deps, env, type, id)), { shared: true, rememberFailures: true });
  }
  if (!response) throw new HttpError(404, "Not found.");

  const headers = new Headers(response.headers);
  headers.set("cache-control", `public, max-age=${BROWSER_TTL_S}`);
  // Set here as well as where the body is made: an entry cached before these headers existed lacks them.
  for (const [name, value] of Object.entries(JSON_HEADERS)) headers.set(name, value);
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
