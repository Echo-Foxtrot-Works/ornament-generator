import { describe, expect, it } from "vitest";
import { handle, type Deps, type Env } from "./handler.ts";

const env: Env = {
  ALLOWED_ORIGINS: "http://localhost:5283, https://www.atomm.com",
  ALLOWED_ORIGIN_SUFFIXES: ".atomm.com",
  NOMINATIM_ORIGIN: "https://nominatim.test",
  OVERPASS_URLS: "https://overpass.test/api/interpreter, https://mirror.test/api/interpreter",
  UPSTREAM_USER_AGENT: "test-agent/1",
};

interface Call {
  url: string;
  init?: RequestInit;
}

/** A network that answers from a script, and a cache that is a Map. */
function world(answers: (call: Call) => Response | Promise<Response>) {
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
  };
  return { deps, calls, store };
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
    expect(calls[0]!.url).toBe("https://nominatim.test/search?format=jsonv2&limit=20&q=Pine%20Hollow%20golf");
    expect(new Headers(calls[0]!.init?.headers).get("user-agent")).toBe("test-agent/1");
  });

  it("asks again with 'golf course' when a bare name finds none", async () => {
    const { deps, calls } = world(({ url }) => Response.json(url.includes("golf") ? [place({})] : [place({ category: "place", type: "town" })]));
    const response = await handle(get("/v1/courses/search?q=Springfield"), env, deps);
    expect(((await body(response)).results as unknown[]).length).toBe(1);
    expect(calls.map((call) => new URL(call.url).searchParams.get("q"))).toEqual(["Springfield", "Springfield golf course"]);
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
    expect(calls[0]!.url).toBe("https://overpass.test/api/interpreter");
    expect(calls[0]!.init?.method).toBe("POST");
    const query = new URLSearchParams(calls[0]!.init?.body as string).get("data")!;
    expect(query).toContain("way(42)->.course;");
    expect(query).toContain("nwr(area.a)[golf];out tags geom;");
  });

  it("falls back to the next Overpass server when one is overloaded", async () => {
    const { deps, calls } = world(({ url }) => (url.includes("mirror") ? Response.json(overpass) : new Response("<html>Too busy</html>", { status: 200 })));
    expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
    expect(calls.map((call) => new URL(call.url).host)).toEqual(["overpass.test", "mirror.test"]);
  });

  it("caches a course, and does not cache a failure", async () => {
    let fail = true;
    const { deps, calls, store } = world(() => (fail ? new Response("busy", { status: 429 }) : Response.json(overpass)));
    expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(503);
    expect(store.size).toBe(0);
    fail = false;
    expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
    expect((await handle(get("/v1/courses/way/42"), env, deps)).status).toBe(200);
    // Both servers failed once, then the first answered and the cache took over.
    expect(calls).toHaveLength(3);
  });

  it("refuses an id that is not a golf course", async () => {
    const { deps, store } = world(() => Response.json({ elements: [{ type: "way", id: 42, tags: { landuse: "forest" } }] }));
    const response = await handle(get("/v1/courses/way/42"), env, deps);
    expect(response.status).toBe(404);
    expect(store.size).toBe(0);
  });

  it("treats Overpass's HTML overload page and a dropped connection as busy", async () => {
    const html = world(() => new Response("<html>Too busy</html>", { status: 200 }));
    expect((await handle(get("/v1/courses/relation/7"), env, html.deps)).status).toBe(503);
    const down = world(() => Promise.reject(new Error("socket hang up")));
    const response = await handle(get("/v1/courses/relation/7"), env, down.deps);
    expect(response.status).toBe(503);
    expect((await body(response)).error).toMatch(/busy/);
  });

  it.each(["/v1/courses/node/42", "/v1/courses/way/42abc", "/v1/courses/way/1234567890123", "/v1/courses/way/42/extra", "/v1/other"])("has nothing at %s", async (path) => {
    const { deps, calls } = world(() => Response.json(overpass));
    expect((await handle(get(path), env, deps)).status).toBe(404);
    expect(calls).toHaveLength(0);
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
