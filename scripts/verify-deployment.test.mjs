import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "./verify-deployment.mjs";

const origin = "https://example.test";
const json = (body, status = 200) => ({ status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) });
const html = (status = 200, body = "<!doctype html><html></html>") => ({ status, json: () => Promise.reject(new Error("not JSON")), text: () => Promise.resolve(body) });
/** What Cloudflare answers a caller its bot protection turns away: a 403 marked as its own, whatever the path. */
const challenge = () => ({ status: 403, headers: new Headers({ "cf-mitigated": "challenge" }), json: () => Promise.reject(new Error("not JSON")), text: () => Promise.resolve("<html><title>Just a moment...</title></html>") });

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
  assert.deepEqual(await inspect({ origin, expectedCommit: "abc", fetch, wait }), { problems: [], blocked: false });
  assert.deepEqual(waits, []);
});

test("waits for the new commit to be served, and stops as soon as it is", async () => {
  const { fetch, wait, waits, asked } = site({ ...healthy, "/health": (times) => json({ ok: true, commit: times < 3 ? "old" : "abc" }) });
  assert.deepEqual((await inspect({ origin, expectedCommit: "abc", fetch, wait, intervalMs: 7 })).problems, []);
  assert.deepEqual(waits, [7, 7]);
  assert.equal(asked.filter((path) => path === "/health").length, 3);
});

test("says so when the old version is still being served after every attempt", async () => {
  const { fetch, wait, waits } = site({ ...healthy, "/health": json({ ok: true, commit: "old" }) });
  const { problems, blocked } = await inspect({ origin, expectedCommit: "abc", fetch, wait, attempts: 3 });
  assert.equal(blocked, false);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /reports commit old, not abc/);
  assert.equal(waits.length, 2);
});

test("accepts any commit when none is expected, and a health answer without one", async () => {
  const { fetch, wait } = site({ ...healthy, "/health": json({ ok: true }) });
  assert.deepEqual((await inspect({ origin, fetch, wait })).problems, []);
});

test("reports each thing that is wrong: no health, no page, an API that is not routed", async () => {
  const { fetch, wait } = site({ "/health": html(404), "/": json({}, 500), "/v1/courses/search?q=a": html(200) });
  const { problems, blocked } = await inspect({ origin, expectedCommit: "abc", fetch, wait, attempts: 1 });
  assert.equal(blocked, false);
  assert.equal(problems.length, 3);
  assert.match(problems[0], /health/);
  assert.match(problems[1], /answers 500/);
  assert.match(problems[2], /not routed/);
});

test("treats a network failure as a wrong answer, not a crash", async () => {
  const { problems } = await inspect({ origin, fetch: () => Promise.reject(new Error("offline")), wait: () => Promise.resolve(), attempts: 1 });
  assert.equal(problems.length, 3);
});

test("says it was blocked, and does not wait, when Cloudflare turns the caller away on every path", async () => {
  // What the first deploy from a GitHub runner met: 403 everywhere, the site never reached.
  const { fetch, wait, waits, asked } = site({ "/health": challenge(), "/": challenge(), "/v1/courses/search?q=a": challenge() });
  assert.deepEqual(await inspect({ origin, expectedCommit: "abc", fetch, wait }), { problems: [], blocked: true });
  assert.deepEqual(waits, []);
  assert.equal(asked.length, 3);
});

test("knows a block by its page when the header is missing", async () => {
  const page = () => html(403, "<html><body>Sorry, you have been blocked</body></html>");
  const { fetch, wait } = site({ "/health": page(), "/": page(), "/v1/courses/search?q=a": page() });
  assert.equal((await inspect({ origin, fetch, wait })).blocked, true);
});

test("does not take a 403 of the site's own for a block", async () => {
  // A plain 403 with no sign of Cloudflare's hand is the deployment answering wrongly, and is a failure.
  const { fetch, wait } = site({ "/health": json({ error: "Forbidden" }, 403), "/": json({ error: "Forbidden" }, 403), "/v1/courses/search?q=a": json({ error: "Forbidden" }, 403) });
  const { problems, blocked } = await inspect({ origin, fetch, wait, attempts: 1 });
  assert.equal(blocked, false);
  assert.equal(problems.length, 3);
});

test("does not call it a block when only one path is refused", async () => {
  const { fetch, wait } = site({ ...healthy, "/health": challenge() });
  const { problems, blocked } = await inspect({ origin, expectedCommit: "abc", fetch, wait, attempts: 1 });
  assert.equal(blocked, false);
  assert.match(problems[0], /health/);
});
