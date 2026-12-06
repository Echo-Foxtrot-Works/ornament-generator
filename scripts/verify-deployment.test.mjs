import assert from "node:assert/strict";
import { test } from "node:test";
import { problems } from "./verify-deployment.mjs";

const origin = "https://example.test";
const json = (body, status = 200) => ({ status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) });
const html = (status = 200) => ({ status, json: () => Promise.reject(new Error("not JSON")), text: () => Promise.resolve("<!doctype html><html></html>") });

/** A site that answers from a table of paths; a function is called with how many times the path has been asked for. */
function site(answers) {
  const asked = [];
  const fetch = (url) => {
    const path = url.slice(origin.length);
    asked.push(path);
    const answer = answers[path];
    return Promise.resolve(typeof answer === "function" ? answer(asked.filter((seen) => seen === path).length) : answer);
  };
  const waits = [];
  return { fetch, asked, waits, wait: (ms) => (waits.push(ms), Promise.resolve()) };
}

const healthy = { "/health": json({ ok: true, commit: "abc" }), "/": html(), "/v1/courses/search?q=a": json({ error: "Search by name." }, 400) };

test("finds nothing wrong with a deployment that serves the page, the API and the expected commit", async () => {
  const { fetch, wait, waits } = site(healthy);
  assert.deepEqual(await problems({ origin, expectedCommit: "abc", fetch, wait }), []);
  assert.deepEqual(waits, []);
});

test("waits for the new commit to be served, and stops as soon as it is", async () => {
  const { fetch, wait, waits, asked } = site({ ...healthy, "/health": (times) => json({ ok: true, commit: times < 3 ? "old" : "abc" }) });
  assert.deepEqual(await problems({ origin, expectedCommit: "abc", fetch, wait, intervalMs: 7 }), []);
  assert.deepEqual(waits, [7, 7]);
  assert.equal(asked.filter((path) => path === "/health").length, 3);
});

test("says so when the old version is still being served after every attempt", async () => {
  const { fetch, wait, waits } = site({ ...healthy, "/health": json({ ok: true, commit: "old" }) });
  const found = await problems({ origin, expectedCommit: "abc", fetch, wait, attempts: 3 });
  assert.equal(found.length, 1);
  assert.match(found[0], /reports commit old, not abc/);
  assert.equal(waits.length, 2);
});

test("accepts any commit when none is expected, and a health answer without one", async () => {
  const { fetch, wait } = site({ ...healthy, "/health": json({ ok: true }) });
  assert.deepEqual(await problems({ origin, fetch, wait }), []);
});

test("reports each thing that is wrong: no health, no page, an API that is not routed", async () => {
  const { fetch, wait } = site({ "/health": html(404), "/": json({}, 500), "/v1/courses/search?q=a": html(200) });
  const found = await problems({ origin, expectedCommit: "abc", fetch, wait, attempts: 1 });
  assert.equal(found.length, 3);
  assert.match(found[0], /health/);
  assert.match(found[1], /answers 500/);
  assert.match(found[2], /not routed/);
});

test("treats a network failure as a wrong answer, not a crash", async () => {
  const found = await problems({ origin, fetch: () => Promise.reject(new Error("offline")), wait: () => Promise.resolve(), attempts: 1 });
  assert.equal(found.length, 3);
});
