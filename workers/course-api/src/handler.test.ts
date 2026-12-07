import { describe, expect, it } from "vitest";
import { handle, type Deps, type Env } from "./handler.ts";

const env: Env = {
  ALLOWED_ORIGINS: "http://localhost:5283, https://www.atomm.com",
  ALLOWED_ORIGIN_SUFFIXES: ".atomm.com",
  NOMINATIM_ORIGIN: "https://nominatim.test",
  OVERPASS_URLS: "https://overpass.test/api/interpreter, https://mirror.test/api/interpreter",
  OSM_API_ORIGIN: "https://osm.test",
  UPSTREAM_USER_AGENT: "test-agent/1",
};

interface Call {
  url: string;
  init?: RequestInit;
}

/** A network that answers from a script, an edge cache that is a Map, and a shared store that is another. */
function world(answers: (call: Call) => Response | Promise<Response>, kept = new Map<string, string>()) {
  const calls: Call[] = [];
  const store = new Map<string, { body: string; headers: Headers }>();
  const deps: Deps = {
    fetch: (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(answers({ url, init }));
    },
    cache: {
      match: (key) => {
        const hit = store.get(key);
        return Promise.resolve(hit ? new Response(hit.body, { headers: hit.headers }) : undefined);
      },
      put: async (key, response) => {
        store.set(key, { body: await response.text(), headers: response.headers });
      },
    },
    store: {
      get: (key) => Promise.resolve(kept.get(key) ?? null),
      put: (key, value) => {
        kept.set(key, value);
        return Promise.resolve();
      },
    },
  };
  return { deps, calls, store, kept };
}

const get = (path: string, headers: Record<string, string> = {}) => new Request(`https://api.test${path}`, { headers });
const place = (over: Record<string, unknown>) => ({ osm_type: "way", osm_id: 42, category: "leisure", type: "golf_course", name: "Pine Hollow Golf Club", display_name: "Pine Hollow Golf Club, Mill Road, Springfield, Ohio, United States", ...over });
const body = async (response: Response) => (await response.json()) as Record<string, unknown>;

describe("search", () => {
  it("returns golf courses that have an area, and nothing else", async () => {
    const { deps, calls } = world(() => Response.json([
      place({}),
      place({ osm_type: "relation", osm_id: 7, name: "", display_name: "Old Links, Fife, Scotland" }),
      place({ osm_type: "node", osm_id: 8 }),
      place({ category: "place", type: "town", osm_id: 9 }),
      place({ osm_id: "42; drop" }),
      null,
    ]));
    const response = await handle(get("/v1/courses/search?q=Pine%20%20Hollow%20golf"), env, deps);
    expect(response.status).toBe(200);
    expect(await body(response)).toEqual({
      results: [
        { id: "way/42", name: "Pine Hollow Golf Club", detail: "Mill Road, Springfield, Ohio, United States" },
        { id: "relation/7", name: "Old Links", detail: "Fife, Scotland" },
      ],
    });
    expect(calls).toHaveLength(1);
    expect(new URL(calls[0]!.url).searchParams.get("q")).toBe("[leisure=golf_course] Pine Hollow golf");
    expect(calls[0]!.url.startsWith("https://nominatim.test/search?format=jsonv2&limit=20&q=")).toBe(true);
    expect(new Headers(calls[0]!.init?.headers).get("user-agent")).toBe("test-agent/1");
  });

  it("asks for golf courses only, and plainly when that finds none", async () => {
    const { deps, calls } = world(({ url }) => Response.json(url.includes("golf_course") ? [] : [place({})]));
    const response = await handle(get("/v1/courses/search?q=Spring%5Bfield%5D"), env, deps);
    expect(((await body(response)).results as unknown[]).length).toBe(1);
    // Brackets in what the person typed cannot alter the filter.
    expect(calls.map((call) => new URL(call.url).searchParams.get("q"))).toEqual(["[leisure=golf_course] Spring field ", "Spring[field]"]);
  });

  it("answers a repeated search from the cache, whatever its case", async () => {
    const { deps, calls } = world(() => Response.json([place({})]));
    await handle(get("/v1/courses/search?q=pine+hollow+golf"), env, deps);
    const again = await handle(get("/v1/courses/search?q=Pine+Hollow+GOLF"), env, deps);
    expect(calls).toHaveLength(1);
    expect(((await body(again)).results as unknown[]).length).toBe(1);
    expect(again.headers.get("cache-control")).toBe("public, max-age=3600");
  });

  it("does not mistake a rate-limit page for no results, or cache it", async () => {
    const { deps, store } = world(() => new Response("<html>rate limited</html>", { status: 200 }));
    expect((await handle(get("/v1/courses/search?q=pine+hollow"), env, deps)).status).toBe(503);
    const object = world(() => Response.json({ error: "Too many requests" }));
    expect((await handle(get("/v1/courses/search?q=pine+hollow"), env, object.deps)).status).toBe(503);
    expect(store.size + object.store.size).toBe(0);
  });

  describe("for a course with holes mapped but no outline", () => {
    // What a name search finds: no golf course, but a housing estate of that name, and a town.
    const estate = { osm_type: "way", osm_id: 900, category: "landuse", type: "residential", name: "Flying Horse North", display_name: "Flying Horse North, Black Forest, El Paso County, Colorado, United States", boundingbox: ["39.04", "39.07", "-104.76", "-104.70"] };
    const town = { osm_type: "relation", osm_id: 901, category: "boundary", type: "administrative", name: "Flying Horse", display_name: "Flying Horse, Colorado", boundingbox: ["38.7", "39.2", "-105.0", "-104.5"] };
    const elsewhere = { ...estate, osm_id: 902, name: "Northgate", display_name: "Northgate, Colorado" };
    const junk = place({ osm_id: 77, name: "Drumm Farm Golf Club", display_name: "Drumm Farm Golf Club, Independence, Missouri" });
    const hole = (id: number, ref: string, lat: number, lon: number) => ({ type: "way", id, tags: { golf: "hole", ref }, center: { lat, lon } });
    // Three holes of one course, and one of another 3 km east in the same box.
    const holes = { elements: [hole(512, "2", 39.05, -104.73), hole(511, "1", 39.052, -104.725), hole(513, "3", 39.047, -104.727), hole(600, "1", 39.05, -104.705)] };
    const answer = (found: () => Response) => ({ url }: Call) => {
      if (url.startsWith("https://nominatim.test")) return Response.json(url.includes("golf_course") ? [junk] : [town, estate, elsewhere]);
      return found();
    };

    it("looks for holes in the small places that carry the name, and offers the place as a course", async () => {
      const { deps, calls } = world(answer(() => Response.json(holes)));
      const response = await handle(get("/v1/courses/search?q=Flying%20Horse%20North"), env, deps);
      // Known by its first hole; the course the filter offered instead comes after it.
      expect(await body(response)).toEqual({
        results: [
          { id: "hole/511", name: "Flying Horse North", detail: "Black Forest, El Paso County, Colorado, United States" },
          { id: "way/77", name: "Drumm Farm Golf Club", detail: "Independence, Missouri" },
        ],
      });
      // Two name searches, then every Overpass server at once with one query.
      expect(calls.map((call) => new URL(call.url).host)).toEqual(["nominatim.test", "nominatim.test", "overpass.test", "mirror.test"]);
      const query = new URLSearchParams(String(calls[2]!.init?.body)).get("data")!;
      // The estate's box only: the town is too large to look through, and Northgate is not what was asked for.
      expect(query).toBe("[out:json][timeout:10];(way[golf=hole](39.0400000,-104.7600000,39.0700000,-104.7000000););out tags center 150;");
    });

    it("does not look when a golf course of that name was found", async () => {
      const { deps, calls } = world(({ url }) => Response.json(url.includes("golf_course") ? [place({ name: "The Club at Flying Horse" })] : [estate]));
      expect(((await body(await handle(get("/v1/courses/search?q=Flying%20Horse"), env, deps))).results as unknown[]).length).toBe(1);
      expect(calls).toHaveLength(1);
    });

    it("still looks when the course found has only some of the words asked for", async () => {
      // What the live service answers: the older course to the south, which is not the one named.
      const south = place({ osm_id: 225, name: "The Club at Flying Horse", display_name: "The Club at Flying Horse, Colorado Springs, Colorado" });
      const { deps } = world(({ url }) => {
        if (url.startsWith("https://nominatim.test")) return Response.json(url.includes("golf_course") ? [south] : [estate]);
        return Response.json(holes);
      });
      expect(((await body(await handle(get("/v1/courses/search?q=Flying%20Horse%20North"), env, deps))).results as { id: string }[]).map((result) => result.id)).toEqual(["hole/511", "way/225"]);
    });

    it("offers nothing for a place with no holes in it", async () => {
      const { deps } = world(answer(() => Response.json({ elements: [] })));
      expect(await body(await handle(get("/v1/courses/search?q=Flying%20Horse%20North"), env, deps))).toEqual({ results: [{ id: "way/77", name: "Drumm Farm Golf Club", detail: "Independence, Missouri" }] });
    });

    it("asks the OpenStreetMap API what is in the likeliest place when no Overpass server answers", async () => {
      const node = (id: number, lat: number, lon: number) => ({ type: "node", id, lat, lon });
      const mapped = { elements: [node(1, 39.05, -104.73), node(2, 39.053, -104.73), node(3, 39.054, -104.728), node(4, 39.057, -104.728), { type: "way", id: 512, nodes: [3, 4], tags: { golf: "hole", ref: "2" } }, { type: "way", id: 511, nodes: [1, 2], tags: { golf: "hole", ref: "1" } }, { type: "way", id: 700, nodes: [1, 3], tags: { highway: "service" } }] };
      const { deps, calls, store } = world(answer(() => new Response("<html>Too busy</html>", { status: 200 })));
      const real = deps.fetch;
      deps.fetch = (url, init) => (url.startsWith("https://osm.test") ? (calls.push({ url, init }), Promise.resolve(Response.json(mapped))) : real(url, init));
      const response = await handle(get("/v1/courses/search?q=Flying%20Horse%20North"), env, deps);
      expect(((await body(response)).results as { id: string }[]).map((result) => result.id)).toEqual(["hole/511", "way/77"]);
      expect(calls.at(-1)!.url).toBe("https://osm.test/api/0.6/map.json?bbox=-104.7600000,39.0400000,-104.7000000,39.0700000");
      // A whole answer, so kept for the day.
      expect([...store.values()][0]!.headers.get("cache-control")).toBe("public, max-age=86400");
    });

    it("keeps what it found when every map service is busy, but only for five minutes", async () => {
      const { deps, store } = world(answer(() => new Response("<html>Too busy</html>", { status: 200 })));
      const response = await handle(get("/v1/courses/search?q=Flying%20Horse%20North"), env, deps);
      expect(((await body(response)).results as { id: string }[]).map((result) => result.id)).toEqual(["way/77"]);
      expect([...store.values()][0]!.headers.get("cache-control")).toBe("public, max-age=300");
      // With nothing found at all, "busy" is the honest answer, and it is not kept.
      const empty = world(({ url }) => (url.startsWith("https://nominatim.test") ? Response.json(url.includes("golf_course") ? [] : [estate]) : new Response("", { status: 504 })));
      expect((await handle(get("/v1/courses/search?q=Flying%20Horse%20North"), env, empty.deps)).status).toBe(503);
      expect(empty.store.size).toBe(0);
    });
  });

  it.each(["", "ab", "x".repeat(81)])("rejects the query %j without calling out", async (query) => {
    const { deps, calls } = world(() => Response.json([]));
    const response = await handle(get(`/v1/courses/search?q=${encodeURIComponent(query)}`), env, deps);
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(calls).toHaveLength(0);
  });
});

describe("course", () => {
  const overpass = {
    elements: [
      { type: "way", id: 42, tags: { leisure: "golf_course", name: "Pine Hollow" }, center: { lat: 1, lon: 2 }, nodes: [1, 2, 3] },
      { type: "way", id: 50, tags: { golf: "hole", ref: "1" }, geometry: [{ lat: 1, lon: 2 }, { lat: 1.001, lon: 2 }], nodes: [4, 5], bounds: {} },
      { type: "relation", id: 60, tags: { golf: "bunker" }, members: [{ type: "way", ref: 61, role: "outer", geometry: [{ lat: 1, lon: 2 }] }] },
    ],
  };
  const busy = () => new Response("<html>Too busy</html>", { status: 200 });
  const hosts = (calls: Call[]) => calls.map((call) => new URL(call.url).host).sort();

  it("asks Overpass for the course's golf features and passes on only what the parser reads", async () => {
    const { deps, calls } = world(() => Response.json(overpass));
    const response = await handle(get("/v1/courses/way/42"), env, deps);
    expect(response.status).toBe(200);
    expect(await body(response)).toEqual({
      elements: [
        { type: "way", id: 42, tags: { leisure: "golf_course", name: "Pine Hollow" } },
        { type: "way", id: 50, tags: { golf: "hole", ref: "1" }, geometry: [{ lat: 1, lon: 2 }, { lat: 1.001, lon: 2 }] },
        { type: "relation", id: 60, tags: { golf: "bunker" }, members: [{ role: "outer", geometry: [{ lat: 1, lon: 2 }] }] },
      ],
    });
    expect(calls[0]!.init?.method).toBe("POST");
    const query = new URLSearchParams(calls[0]!.init?.body as string).get("data")!;
    // The golf test is in the query itself, so a non-course id costs the server a lookup, not an area search.
    expect(query).toContain("way(42)[leisure=golf_course]->.course;");
    // Full geometry, members included: "out tags geom" would drop every multipolygon's outline.
    expect(query).toContain("(nwr(area.a)[golf];way(area.a)[natural=wood];way(area.a)[landuse=forest];node(area.a)[natural=tree];);out geom;");
  });

  it("asks every Overpass server at once and takes the first that works", async () => {
    const { deps, calls } = world(({ url }) => (url.includes("mirror") ? Response.json(overpass) : busy()));
    expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
    expect(hosts(calls)).toEqual(["mirror.test", "overpass.test"]);
  });

  it("lets OpenStreetMap decide that an id is not a golf course, and remembers the answer", async () => {
    // Overpass finds nothing for it; that alone could be a mirror that has not caught up.
    const { deps, calls, store, kept } = world(({ url }) => (url.includes("osm.test") ? Response.json({ elements: [{ type: "way", id: 42, tags: { landuse: "forest" } }] }) : Response.json({ elements: [] })));
    const response = await handle(get("/v1/courses/way/42"), env, deps);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    // Only the element itself was fetched, never its outline or its surroundings.
    expect(calls.map((call) => call.url).filter((url) => url.includes("osm.test"))).toEqual(["https://osm.test/api/0.6/way/42.json"]);
    expect(kept.size).toBe(0);
    // Asked again, it answers from memory: a wrong id cannot be used to send the map services work.
    const before = calls.length;
    const again = await handle(get("/v1/courses/way/42"), env, deps);
    expect(again.status).toBe(404);
    expect((await body(again)).error).toMatch(/No golf course/);
    expect(calls).toHaveLength(before);
    expect([...store.values()][0]!.headers.get("cache-control")).toBe("public, max-age=86400");
  });

  it("falls back when a server refuses outright, whatever status it uses", async () => {
    // One mirror blocks us with 403, the others time out: none of that is an answer about the course.
    const { deps, calls } = world(({ url }) => {
      if (url.includes("osm.test")) return new Response("", { status: 503 });
      return new Response("Forbidden", { status: url.includes("mirror") ? 403 : 504 });
    });
    expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(503);
    expect(hosts(calls)).toContain("osm.test");
  });

  it("does not trust an answer Overpass cut short", async () => {
    const cutShort = { remark: "runtime error: Query run out of memory using about 2048 MB of RAM.", elements: [overpass.elements[0]] };
    const { deps, calls, kept } = world(({ url }) => (url.includes("osm.test") ? new Response("", { status: 503 }) : Response.json(cutShort)));
    expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(503);
    expect(hosts(calls)).toContain("osm.test");
    expect(kept.size).toBe(0);
  });

  it("keeps a course with nothing mapped inside it only briefly, and out of the shared store", async () => {
    const { deps, store, kept } = world(() => Response.json({ elements: [overpass.elements[0]] }));
    expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
    expect(kept.size).toBe(0);
    expect([...store.values()][0]!.headers.get("cache-control")).toBe("public, max-age=3600");
  });

  it("stops reading a body that is larger than a course could be", async () => {
    let sent = 0;
    const chunk = new Uint8Array(1_000_000).fill(32);
    const endless = () => new Response(new ReadableStream({ pull(controller) { sent += chunk.byteLength; controller.enqueue(chunk); } }));
    const { deps } = world(({ url }) => (url.includes("osm.test") ? new Response("", { status: 503 }) : endless()));
    expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(502);
    // Two servers, each abandoned just past the 6 MB a course may be: not the whole stream.
    expect(sent).toBeLessThan(20_000_000);
  });

  it.each(["/v1/courses/node/42", "/v1/courses/way/42abc", "/v1/courses/way/1234567890123", "/v1/courses/way/42/extra", "/v1/courses/way/042", "/v1/courses/way/0", "/v1/other"])("has nothing at %s", async (path) => {
    const { deps, calls } = world(() => Response.json(overpass));
    expect((await handle(get(path), env, deps)).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  // When no Overpass server is usable, OpenStreetMap's own API answers. It
  // returns everything in the course's bounding box, node ids and all.
  describe("from the OpenStreetMap API", () => {
    // A square course from (0,0) to (0.01,0.01); a second course lies just east of it, inside nothing.
    const node = (id: number, lat: number, lon: number) => ({ type: "node", id, lat, lon });
    const outline = [node(1, 0, 0), node(2, 0, 0.01), node(3, 0.01, 0.01), node(4, 0.01, 0)];
    const full = { elements: [...outline, { type: "way", id: 42, nodes: [1, 2, 3, 4, 1], tags: { leisure: "golf_course", name: "Pine Hollow" } }] };
    const area = {
      elements: [
        ...outline,
        node(10, 0.002, 0.005), node(11, 0.008, 0.005),
        node(20, 0.002, 0.02), node(21, 0.008, 0.02),
        node(30, 0.004, 0.004), node(31, 0.004, 0.006), node(32, 0.005, 0.005),
        node(40, 0.009, 0.009), node(41, 0.012, 0.012), node(42, 0.013, 0.013),
        { type: "way", id: 50, nodes: [10, 11], tags: { golf: "hole", ref: "1" } },
        // The neighbour's hole: in the box Overpass would have excluded, outside the outline.
        { type: "way", id: 51, nodes: [20, 21], tags: { golf: "hole", ref: "1" } },
        { type: "way", id: 52, nodes: [30, 31, 32, 30], tags: {} },
        { type: "relation", id: 60, tags: { golf: "bunker", type: "multipolygon" }, members: [{ type: "way", ref: 52, role: "outer" }] },
        // Mostly outside: one end in, middle and far end out.
        { type: "way", id: 53, nodes: [40, 41, 42], tags: { golf: "cartpath" } },
        // Not golf at all.
        { type: "way", id: 54, nodes: [10, 30], tags: { highway: "service" } },
        // A node the way refers to but the answer lacks is skipped, not fatal.
        { type: "way", id: 55, nodes: [10, 999, 11], tags: { golf: "fairway" } },
      ],
    };
    const osm = ({ url }: Call) => {
      if (url.endsWith("/way/42.json")) return Response.json({ elements: [full.elements.at(-1)] });
      if (url.includes("/full.json")) return Response.json(full);
      if (url.includes("/map.json")) return Response.json(area);
      return busy();
    };

    it("keeps the golf features inside the course's outline", async () => {
      const { deps, calls } = world(osm);
      const response = await handle(get("/v1/courses/way/42"), env, deps);
      expect(response.status).toBe(200);
      expect(await body(response)).toEqual({
        elements: [
          { type: "way", id: 42, tags: { leisure: "golf_course", name: "Pine Hollow" } },
          { type: "way", id: 50, tags: { golf: "hole", ref: "1" }, geometry: [{ lat: 0.002, lon: 0.005 }, { lat: 0.008, lon: 0.005 }] },
          { type: "relation", id: 60, tags: { golf: "bunker", type: "multipolygon" }, members: [{ role: "outer", geometry: [{ lat: 0.004, lon: 0.004 }, { lat: 0.004, lon: 0.006 }, { lat: 0.005, lon: 0.005 }, { lat: 0.004, lon: 0.004 }] }] },
          { type: "way", id: 55, tags: { golf: "fairway" }, geometry: [{ lat: 0.002, lon: 0.005 }, { lat: 0.008, lon: 0.005 }] },
        ],
      });
      const asked = calls.map((call) => call.url).filter((url) => url.startsWith("https://osm.test"));
      expect(asked).toEqual(["https://osm.test/api/0.6/way/42.json", "https://osm.test/api/0.6/way/42/full.json", "https://osm.test/api/0.6/map.json?bbox=0.0000000,0.0000000,0.0100000,0.0100000"]);
      expect(new Headers(calls.at(-1)!.init?.headers).get("user-agent")).toBe("test-agent/1");
    });

    it("is used when Overpass answers with nothing, as a lagging mirror does", async () => {
      const { deps } = world((call) => (call.url.includes("osm.test") ? osm(call) : Response.json({ elements: [] })));
      expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
    });

    it("reads a course mapped as a relation from its member ways", async () => {
      const relation = { elements: [...outline, { type: "way", id: 7, nodes: [1, 2, 3] }, { type: "way", id: 8, nodes: [3, 4, 1] }, { type: "relation", id: 42, tags: { leisure: "golf_course" }, members: [{ type: "way", ref: 7, role: "outer" }, { type: "way", ref: 8, role: "outer" }] }] };
      const { deps } = world((call) => {
        if (call.url.endsWith("/relation/42.json")) return Response.json({ elements: [relation.elements.at(-1)] });
        return call.url.includes("/full.json") ? Response.json(relation) : osm(call);
      });
      const response = await handle(get("/v1/courses/relation/42"), env, deps);
      const elements = (await body(response)).elements as { id: number }[];
      expect(elements.map((element) => element.id)).toEqual([42, 50, 60, 55]);
    });

    it("refuses what is not a golf course, or has no outline, or is implausibly large", async () => {
      const golf = { type: "way", id: 42, nodes: [1, 2, 3, 1], tags: { leisure: "golf_course" } };
      const answering = (self: unknown, outline: unknown) => world((call) => (call.url.endsWith("/way/42.json") ? Response.json({ elements: [self] }) : call.url.includes("/full.json") ? Response.json(outline) : busy()));

      const forest = answering({ type: "way", id: 42, nodes: [1, 2], tags: { landuse: "forest" } }, {});
      expect((await handle(get("/v1/courses/way/42"), env, forest.deps)).status).toBe(404);
      // The outline of something that is not a course is never downloaded.
      expect(forest.calls.some((call) => call.url.includes("/full.json"))).toBe(false);

      const hollow = answering({ ...golf, nodes: [] }, { elements: [{ ...golf, nodes: [] }] });
      expect((await handle(get("/v1/courses/way/42"), env, hollow.deps)).status).toBe(404);

      const huge = answering(golf, { elements: [node(1, 0, 0), node(2, 0, 1), node(3, 1, 1), golf] });
      const response = await handle(get("/v1/courses/way/42"), env, huge.deps);
      expect(response.status).toBe(502);
      expect(huge.calls.some((call) => call.url.includes("/map.json"))).toBe(false);
    });

    it("keeps a course from the fallback for a week, not three months", async () => {
      const ttls: number[] = [];
      const { deps } = world(osm);
      const watched = { ...deps, store: { get: () => Promise.resolve(null), put: (_key: string, _value: string, ttl: number) => { ttls.push(ttl); return Promise.resolve(); } } };
      expect((await handle(get("/v1/courses/way/42"), env, watched)).status).toBe(200);
      expect(ttls).toEqual([7 * 86_400]);
    });

    it("answers 404 for an id OpenStreetMap does not have or has deleted", async () => {
      for (const status of [404, 410]) {
        const { deps } = world((call) => (call.url.includes("osm.test") ? new Response("", { status }) : Response.json({ elements: [] })));
        const response = await handle(get("/v1/courses/way/42"), env, deps);
        expect(response.status).toBe(404);
        expect((await body(response)).error).toMatch(/No golf course/);
      }
    });

    it("says the service is busy when it fails too", async () => {
      const html = world(busy);
      expect((await handle(get("/v1/courses/relation/7"), env, html.deps)).status).toBe(503);
      const down = world(() => Promise.reject(new Error("socket hang up")));
      const response = await handle(get("/v1/courses/relation/7"), env, down.deps);
      expect(response.status).toBe(503);
      expect((await body(response)).error).toMatch(/busy/);
    });
  });

  describe("known by one of its holes", () => {
    // Hole 1 runs north from (0,0). Hole 2 starts 100 m east of its green. A third hole, of another course, is 1 km east.
    const line = (id: number, ref: string, lon: number, south: number) => ({ type: "way", id, tags: { golf: "hole", ref }, geometry: [{ lat: south, lon }, { lat: south + 0.003, lon }], nodes: [1, 2] });
    const area = (golf: string, id: number, lat: number, lon: number) => ({ type: "way", id, tags: { golf }, geometry: [{ lat, lon }, { lat: lat + 0.0001, lon }, { lat, lon: lon + 0.0001 }, { lat, lon }] });
    const nearby = [
      line(511, "1", 0, 0),
      line(512, "2", 0.0009, 0.003),
      line(600, "1", 0.009, 0),
      area("green", 520, 0.003, 0),
      area("bunker", 521, 0.004, 0.0012),
      // The neighbour's green, and a bunker of nobody's.
      area("green", 620, 0.003, 0.009),
      area("bunker", 621, 0.02, 0.02),
      { type: "relation", id: 530, tags: { golf: "fairway", type: "multipolygon" }, members: [{ type: "way", ref: 531, role: "outer", geometry: [{ lat: 0.001, lon: 0 }, { lat: 0.002, lon: 0.0001 }] }] },
      { type: "node", id: 540, tags: { golf: "pin" }, lat: 0.003, lon: 0 },
    ];
    const ids = async (response: Response) => ((await body(response)).elements as { type: string; id: number }[]).map((element) => `${element.type}/${element.id}`);

    it("takes the holes that chain from it and the features beside them, and leaves the neighbour's", async () => {
      const { deps, calls } = world(() => Response.json({ elements: [{ type: "way", id: 511, tags: { golf: "hole", ref: "1" } }, ...nearby] }));
      const response = await handle(get("/v1/courses/hole/511"), env, deps);
      expect(response.status).toBe(200);
      // First what stands for the course, then its holes, then what lies beside them. No pin: a point has no shape to read.
      expect(await ids(response)).toEqual(["holes/511", "way/511", "way/512", "way/520", "way/521", "relation/530"]);
      expect(new URLSearchParams(String(calls[0]!.init?.body)).get("data")).toBe("[out:json][timeout:25];way(511)[golf=hole]->.hole;.hole out tags;nwr(around.hole:2500)[golf]->.golf;way.golf[golf=hole]->.holes;(.golf;way(around.holes:500)[natural=wood];way(around.holes:500)[landuse=forest];node(around.holes:150)[natural=tree];);out geom;");
    });

    it("hands on the woods and single trees beside the holes, and no others", async () => {
      const scenery = [
        // A tree by the first hole and one a kilometre off.
        { type: "node", id: 700, tags: { natural: "tree" }, lat: 0.0005, lon: 0.0005 },
        { type: "node", id: 701, tags: { natural: "tree" }, lat: 0.0005, lon: 0.01 },
        // A wood along the hole, one far away, and a forest mapped as a relation, which is never taken.
        { type: "way", id: 710, tags: { natural: "wood" }, geometry: [{ lat: 0, lon: 0.001 }, { lat: 0.002, lon: 0.001 }, { lat: 0.002, lon: 0.002 }, { lat: 0, lon: 0.001 }] },
        { type: "way", id: 711, tags: { landuse: "forest" }, geometry: [{ lat: 0.05, lon: 0.05 }, { lat: 0.051, lon: 0.05 }, { lat: 0.051, lon: 0.051 }, { lat: 0.05, lon: 0.05 }] },
        { type: "relation", id: 712, tags: { natural: "wood", type: "multipolygon" }, members: [{ type: "way", ref: 713, role: "outer", geometry: [{ lat: 0, lon: 0.001 }, { lat: 0.002, lon: 0.001 }] }] },
      ];
      const { deps } = world(() => Response.json({ elements: [{ type: "way", id: 511, tags: { golf: "hole", ref: "1" } }, ...nearby, ...scenery] }));
      const response = await handle(get("/v1/courses/hole/511"), env, deps);
      const elements = (await body(response)).elements as { type: string; id: number; lat?: number; lon?: number }[];
      expect(elements.map((element) => `${element.type}/${element.id}`)).toEqual(["holes/511", "way/511", "way/512", "way/520", "way/521", "relation/530", "node/700", "way/710"]);
      // A tree is a point, so it keeps its place; the pin, also a point, is still left out.
      expect(elements.find((element) => element.id === 700)).toMatchObject({ lat: 0.0005, lon: 0.0005 });
    });

    it("gives the same course whichever of its holes is asked for", async () => {
      const { deps } = world(() => Response.json({ elements: [{ type: "way", id: 512, tags: { golf: "hole" } }, ...nearby] }));
      expect((await ids(await handle(get("/v1/courses/hole/512"), env, deps))).slice(1).sort()).toEqual(["relation/530", "way/511", "way/512", "way/520", "way/521"]);
    });

    it("falls back to the OpenStreetMap API, asking for a box round the hole", async () => {
      const node = (id: number, lat: number, lon: number) => ({ type: "node", id, lat, lon });
      const mapped = {
        elements: [
          node(1, 0, 0), node(2, 0.003, 0), node(3, 0.003, 0.0009), node(4, 0.006, 0.0009), node(5, 0.003, 0.0001), node(6, 0.0031, 0), node(7, 0, 0.009), node(8, 0.003, 0.009),
          { type: "way", id: 511, nodes: [1, 2], tags: { golf: "hole", ref: "1" } },
          { type: "way", id: 512, nodes: [3, 4], tags: { golf: "hole", ref: "2" } },
          { type: "way", id: 600, nodes: [7, 8], tags: { golf: "hole", ref: "1" } },
          { type: "way", id: 520, nodes: [2, 5, 6, 2], tags: { golf: "green" } },
          { type: "way", id: 700, nodes: [1, 3], tags: { highway: "service" } },
        ],
      };
      const { deps, calls } = world(({ url }) => {
        if (url.endsWith("/way/511.json")) return Response.json({ elements: [mapped.elements[8]] });
        if (url.includes("/full.json")) return Response.json({ elements: [mapped.elements[0], mapped.elements[1], mapped.elements[8]] });
        if (url.includes("/map.json")) return Response.json(mapped);
        return busy();
      });
      expect(await ids(await handle(get("/v1/courses/hole/511"), env, deps))).toEqual(["holes/511", "way/511", "way/512", "way/520"]);
      const box = new URL(calls.find((call) => call.url.includes("/map.json"))!.url).searchParams.get("bbox")!.split(",").map(Number);
      // 2.5 km each way from a hole 330 m long: about 0.0226 degrees.
      expect(box[1]).toBeCloseTo(-0.0226, 3);
      expect(box[3]).toBeCloseTo(0.0256, 3);
      expect(box[2]! - box[0]!).toBeCloseTo(0.0449, 3);
    });

    it("refuses a way that is not a hole, and remembers the answer", async () => {
      const { deps, calls } = world(({ url }) => (url.endsWith("/way/9.json") ? Response.json({ elements: [{ type: "way", id: 9, tags: { highway: "motorway" } }] }) : Response.json({ elements: [] })));
      const response = await handle(get("/v1/courses/hole/9"), env, deps);
      expect(response.status).toBe(404);
      const before = calls.length;
      expect((await handle(get("/v1/courses/hole/9"), env, deps)).status).toBe(404);
      expect(calls).toHaveLength(before);
      expect((await handle(get("/v1/courses/hole/09"), env, deps)).status).toBe(404);
      expect((await handle(get("/v1/courses/node/9"), env, deps)).status).toBe(404);
    });
  });

  describe("keeping what was fetched", () => {
    it("fetches a course only once", async () => {
      const { deps, calls, kept } = world(() => Response.json(overpass));
      expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
      const after = calls.length;
      expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
      expect(calls).toHaveLength(after);
      expect([...kept.keys()]).toEqual(["v6/course/way/42"]);
    });

    it("remembers that the services are down for a minute, at the edge only", async () => {
      const { deps, calls, store, kept } = world(() => new Response("busy", { status: 429 }));
      expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(503);
      const after = calls.length;
      // A retry storm replays the failure instead of repeating four upstream calls each time.
      const again = await handle(get("/v1/courses/way/42"), env, deps);
      expect(again.status).toBe(503);
      expect((await body(again)).error).toMatch(/busy/);
      expect(calls).toHaveLength(after);
      expect([...store.values()][0]!.headers.get("cache-control")).toBe("public, max-age=60");
      expect(kept.size).toBe(0);
    });

    it("serves a course another location fetched, with every map service down", async () => {
      const first = world(() => Response.json(overpass));
      await handle(get("/v1/courses/way/42"), env, first.deps);
      // A different location: its own empty edge cache, the same shared store.
      const elsewhere = world(() => Promise.reject(new Error("down")), first.kept);
      const response = await handle(get("/v1/courses/way/42"), env, elsewhere.deps);
      expect(response.status).toBe(200);
      expect(((await body(response)).elements as unknown[]).length).toBe(3);
      expect(elsewhere.calls).toHaveLength(0);
      // And it is now in that location's edge cache too.
      expect(elsewhere.store.size).toBe(1);
    });

    it("keeps searches in the edge cache only", async () => {
      const { deps, kept } = world(() => Response.json([place({})]));
      await handle(get("/v1/courses/search?q=pine+hollow+golf"), env, deps);
      expect(kept.size).toBe(0);
    });

    // A network whose answers wait until the test lets them go, so two requests can overlap.
    const held = (answer: (call: Call) => Response) => {
      let release = () => {};
      const gate = new Promise<void>((resolve) => { release = resolve; });
      return { release, ...world(async (call) => { await gate; return answer(call); }) };
    };
    const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

    it("fetches a course once for two people who ask at the same moment", async () => {
      const { deps, calls, release } = held(() => Response.json(overpass));
      const both = [handle(get("/v1/courses/way/42"), env, deps), handle(get("/v1/courses/way/42"), env, deps)];
      await turn();
      release();
      const [first, second] = await Promise.all(both);
      // One round: each Overpass server asked once, not once per caller.
      expect(hosts(calls)).toEqual(["mirror.test", "overpass.test"]);
      // Each caller has a response of its own to read.
      expect(first).not.toBe(second);
      expect(first!.status).toBe(200);
      expect(await body(first!)).toEqual(await body(second!));
      expect(((await body(await handle(get("/v1/courses/way/42"), env, deps))).elements as unknown[]).length).toBe(3);
      expect(calls).toHaveLength(2);
    });

    it("does not share one course's fetch with a request for another", async () => {
      const { deps, calls, release } = held(() => Response.json(overpass));
      const both = [handle(get("/v1/courses/way/42"), env, deps), handle(get("/v1/courses/relation/42"), env, deps)];
      await turn();
      release();
      await Promise.all(both);
      expect(calls).toHaveLength(4);
    });

    it("shares a failure between simultaneous requests, and forgets the attempt once it is over", async () => {
      const { deps, calls, release } = held(() => new Response("busy", { status: 429 }));
      const both = [handle(get("/v1/courses/way/42"), env, deps), handle(get("/v1/courses/way/42"), env, deps)];
      await turn();
      release();
      const answers = await Promise.all(both);
      expect(answers.map((response) => response.status)).toEqual([503, 503]);
      expect((await body(answers[1]!)).error).toMatch(/busy/);
      // Two Overpass servers, then the element from OpenStreetMap: once.
      expect(calls).toHaveLength(3);
      // Nothing is left behind: a later request with nothing cached (another location's cache here) fetches for itself.
      const fresh = world(() => Response.json(overpass));
      expect((await handle(get("/v1/courses/way/42"), env, fresh.deps)).status).toBe(200);
      expect(fresh.calls).toHaveLength(2);
    });

    it("still answers when the shared store is broken", async () => {
      const { deps } = world(() => Response.json(overpass));
      const broken = { ...deps, store: { get: () => Promise.reject(new Error("KV down")), put: () => Promise.reject(new Error("KV down")) } };
      expect((await handle(get("/v1/courses/way/42"), env, broken)).status).toBe(200);
    });
  });
});

describe("access", () => {
  const { deps } = world(() => Response.json([]));

  it.each([
    ["http://localhost:5283", true],
    ["https://www.atomm.com", true],
    ["https://studio.atomm.com", true],
    ["https://a.b.atomm.com", true],
    ["http://studio.atomm.com", false],
    // The suffix names hosts on the default https port, not other services on them.
    ["https://studio.atomm.com:8443", false],
    ["https://www.atomm.com:8443", false],
    ["https://studio.atomm.com:443", false],
    ["https://studio.atomm.com/", false],
    ["https://user@studio.atomm.com", false],
    ["https://atomm.com", false],
    ["https://studio.atomm.com.", false],
    ["https://notatomm.com", false],
    ["null", false],
    ["https://evil-atomm.com.example", false],
    ["https://example.com", false],
    ["not a url", false],
  ])("origin %s allowed: %s", async (origin, allowed) => {
    const response = await handle(get("/health", { origin }), env, deps);
    expect(response.headers.get("access-control-allow-origin")).toBe(allowed ? origin : null);
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("says in /health which commit it was deployed from, when the deploy named one, and never lets that be cached", async () => {
    const { deps, calls } = world(() => Response.json([]));
    const plain = await handle(get("/health"), env, deps);
    expect(await body(plain)).toEqual({ ok: true });
    const named = await handle(get("/health"), { ...env, DEPLOYMENT_COMMIT: "abc123" }, deps);
    expect(await body(named)).toEqual({ ok: true, commit: "abc123" });
    expect(named.headers.get("cache-control")).toBe("no-store");
    expect(calls).toHaveLength(0);
  });

  it("marks its JSON as JSON only, whether it is an answer, an error or a cached copy", async () => {
    const found = world(() => Response.json([place({})]));
    const responses = [
      await handle(get("/health"), env, found.deps),
      await handle(get("/v1/other"), env, found.deps),
      await handle(get("/v1/courses/search?q=pine+hollow"), env, found.deps),
      await handle(get("/v1/courses/search?q=pine+hollow"), env, found.deps),
    ];
    expect(responses.map((response) => response.status)).toEqual([200, 404, 200, 200]);
    for (const response of responses) {
      expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    }
  });

  it("answers a preflight", async () => {
    const response = await handle(new Request("https://api.test/v1/courses/search", { method: "OPTIONS", headers: { origin: "https://www.atomm.com" } }), env, deps);
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://www.atomm.com");
  });

  it("limits an IPv6 client by its /64, not by one of its addresses", async () => {
    const keys: string[] = [];
    const limited = { ...env, REQUEST_LIMITER: { limit: ({ key }: { key: string }) => { keys.push(key); return Promise.resolve({ success: true }); } } };
    for (const address of ["2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::1", "203.0.113.9"]) {
      await handle(get("/v1/courses/way/1x", { "cf-connecting-ip": address }), limited, deps);
    }
    expect(keys).toEqual(["2001:db8:1:2", "2001:db8:1:2", "203.0.113.9"]);
  });

  it("accepts only GET, and stops a client that is over its limit", async () => {
    expect((await handle(new Request("https://api.test/v1/courses/way/42", { method: "POST" }), env, deps)).status).toBe(405);
    const limited = { ...env, REQUEST_LIMITER: { limit: () => Promise.resolve({ success: false }) } };
    expect((await handle(get("/v1/courses/way/42"), limited, deps)).status).toBe(429);
    expect((await handle(get("/health"), limited, deps)).status).toBe(200);
  });
});
