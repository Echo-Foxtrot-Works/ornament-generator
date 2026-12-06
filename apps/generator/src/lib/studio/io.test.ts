import { afterEach, describe, expect, it, vi } from "vitest";
import { io } from "#lib/studio/io.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** A fetch that never answers, and fails as a real one does when its signal aborts. */
const hangs = (_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Each test asks for its own path: answers are kept for the session.
describe("io.fetchJson", () => {
  it("keeps an answer, so asking again does not fetch again", async () => {
    const fetch = vi.fn(async () => json({ holes: 18 }));
    vi.stubGlobal("fetch", fetch);
    expect(await io.fetchJson("/v1/kept")).toEqual({ holes: 18 });
    expect(await io.fetchJson("/v1/kept")).toEqual({ holes: 18 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("treats a body that is not JSON as a failure, and does not keep it", async () => {
    const fetch = vi.fn(async () => new Response("<html>Bad gateway</html>", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await expect(io.fetchJson("/v1/not-json")).rejects.toThrow("Something went wrong. Please try again.");
    fetch.mockImplementation(async () => json({ ok: true }));
    expect(await io.fetchJson("/v1/not-json")).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("words a failed status, and asks again next time", async () => {
    const fetch = vi.fn(async () => json({ error: "busy" }, 503));
    vi.stubGlobal("fetch", fetch);
    await expect(io.fetchJson("/v1/busy")).rejects.toThrow("The map data service is busy. Please try again in a minute.");
    await expect(io.fetchJson("/v1/busy")).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("stops the request when the caller cancels", async () => {
    const fetch = vi.fn(hangs);
    vi.stubGlobal("fetch", fetch);
    const caller = new AbortController();
    const answer = io.fetchJson("/v1/cancelled", caller.signal);
    caller.abort();
    await expect(answer).rejects.toMatchObject({ name: "AbortError" });
    expect((fetch.mock.calls[0]![1] as RequestInit).signal?.aborted).toBe(true);
  });

  it("does not ask at all for a caller that has already cancelled", async () => {
    const fetch = vi.fn(hangs);
    vi.stubGlobal("fetch", fetch);
    const caller = new AbortController();
    caller.abort();
    await expect(io.fetchJson("/v1/too-late", caller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("gives up a request that never answers", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(hangs));
    const answer = io.fetchJson("/v1/hung");
    const failure = expect(answer).rejects.toThrow("The course service took too long to answer. Please try again.");
    await vi.advanceTimersByTimeAsync(60_000);
    await failure;
  });

  it("says so when the network is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(io.fetchJson("/v1/offline")).rejects.toThrow("Could not reach the course service. Check your connection and try again.");
  });
});
