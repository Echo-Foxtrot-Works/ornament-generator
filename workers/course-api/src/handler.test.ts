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
    expect(query).toContain("way(42)->.course;");
    expect(query).toContain("nwr(area.a)[golf];out tags geom;");
  });

  it("asks every Overpass server at once and takes the first that works", async () => {
    const { deps, calls } = world(({ url }) => (url.includes("mirror") ? Response.json(overpass) : busy()));
    expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
    expect(hosts(calls)).toEqual(["mirror.test", "overpass.test"]);
  });

  it("refuses an id that is not a golf course, without trying anywhere else", async () => {
    const { deps, calls, store, kept } = world(() => Response.json({ elements: [{ type: "way", id: 42, tags: { landuse: "forest" } }] }));
    const response = await handle(get("/v1/courses/way/42"), env, deps);
    expect(response.status).toBe(404);
    expect(hosts(calls)).not.toContain("osm.test");
    expect(store.size + kept.size).toBe(0);
  });

  it.each(["/v1/courses/node/42", "/v1/courses/way/42abc", "/v1/courses/way/1234567890123", "/v1/courses/way/42/extra", "/v1/other"])("has nothing at %s", async (path) => {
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
      expect(asked).toEqual(["https://osm.test/api/0.6/way/42/full.json", "https://osm.test/api/0.6/map.json?bbox=0,0,0.01,0.01"]);
      expect(new Headers(calls.at(-1)!.init?.headers).get("user-agent")).toBe("test-agent/1");
    });

    it("is used when Overpass answers with nothing, as a lagging mirror does", async () => {
      const { deps } = world((call) => (call.url.includes("osm.test") ? osm(call) : Response.json({ elements: [] })));
      expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
    });

    it("reads a course mapped as a relation from its member ways", async () => {
      const relation = { elements: [...outline, { type: "way", id: 7, nodes: [1, 2, 3] }, { type: "way", id: 8, nodes: [3, 4, 1] }, { type: "relation", id: 42, tags: { leisure: "golf_course" }, members: [{ type: "way", ref: 7, role: "outer" }, { type: "way", ref: 8, role: "outer" }] }] };
      const { deps } = world((call) => (call.url.includes("/full.json") ? Response.json(relation) : osm(call)));
      const response = await handle(get("/v1/courses/relation/42"), env, deps);
      const elements = (await body(response)).elements as { id: number }[];
      expect(elements.map((element) => element.id)).toEqual([42, 50, 60, 55]);
    });

    it("refuses what is not a golf course, or has no outline, or is implausibly large", async () => {
      const forest = world((call) => (call.url.includes("/full.json") ? Response.json({ elements: [{ type: "way", id: 42, nodes: [1, 2], tags: { landuse: "forest" } }] }) : busy()));
      expect((await handle(get("/v1/courses/way/42"), env, forest.deps)).status).toBe(404);
      const hollow = world((call) => (call.url.includes("/full.json") ? Response.json({ elements: [{ type: "way", id: 42, nodes: [], tags: { leisure: "golf_course" } }] }) : busy()));
      expect((await handle(get("/v1/courses/way/42"), env, hollow.deps)).status).toBe(404);
      const giant = { elements: [node(1, 0, 0), node(2, 0, 1), node(3, 1, 1), { type: "way", id: 42, nodes: [1, 2, 3, 1], tags: { leisure: "golf_course" } }] };
      const huge = world((call) => (call.url.includes("/full.json") ? Response.json(giant) : busy()));
      const response = await handle(get("/v1/courses/way/42"), env, huge.deps);
      expect(response.status).toBe(502);
      expect(huge.calls.some((call) => call.url.includes("/map.json"))).toBe(false);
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

  describe("keeping what was fetched", () => {
    it("does not keep a failure, and fetches a course only once", async () => {
      let fail = true;
      const { deps, calls, store, kept } = world(() => (fail ? new Response("busy", { status: 429 }) : Response.json(overpass)));
      expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(503);
      expect(store.size + kept.size).toBe(0);
      fail = false;
      expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
      const after = calls.length;
      expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
      expect(calls).toHaveLength(after);
      expect([...kept.keys()]).toEqual(["v2/course/way/42"]);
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
    ["http://studio.atomm.com", false],
    ["https://evil-atomm.com.example", false],
    ["https://example.com", false],
    ["not a url", false],
  ])("origin %s allowed: %s", async (origin, allowed) => {
    const response = await handle(get("/health", { origin }), env, deps);
    expect(response.headers.get("access-control-allow-origin")).toBe(allowed ? origin : null);
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("answers a preflight", async () => {
    const response = await handle(new Request("https://api.test/v1/courses/search", { method: "OPTIONS", headers: { origin: "https://www.atomm.com" } }), env, deps);
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://www.atomm.com");
  });

  it("accepts only GET, and stops a client that is over its limit", async () => {
    expect((await handle(new Request("https://api.test/v1/courses/way/42", { method: "POST" }), env, deps)).status).toBe(405);
    const limited = { ...env, REQUEST_LIMITER: { limit: () => Promise.resolve({ success: false }) } };
    expect((await handle(get("/v1/courses/way/42"), limited, deps)).status).toBe(429);
    expect((await handle(get("/health"), limited, deps)).status).toBe(200);
  });
});
