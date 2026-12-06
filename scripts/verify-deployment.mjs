// Checks that a deployment is really serving: the studio's page, and the course API behind it, at the
// commit that was just deployed. Run by CI after `wrangler deploy`:
//
//   DEPLOYMENT_URL=https://ornaments.echofoxtrot.works EXPECTED_COMMIT=<sha> node scripts/verify-deployment.mjs
//
// A new version takes a moment to reach every Cloudflare location, so the commit is waited for, not
// asked for once. Nothing here calls the map services: the API is probed with a request it refuses.
import { fileURLToPath } from "node:url";

/**
 * What is wrong with the deployment at `origin`, as a list of sentences; empty when nothing is.
 * `fetch` and `wait` are passed in so a test can stand in for the network and the clock.
 */
export async function problems({ origin, expectedCommit, fetch, wait, attempts = 30, intervalMs = 5_000 }) {
  const found = [];
  const get = async (path) => {
    try {
      return await fetch(`${origin}${path}`, { headers: { "cache-control": "no-cache" } });
    } catch (error) {
      return { status: 0, text: () => Promise.resolve(String(error)), json: () => Promise.reject(error) };
    }
  };

  // The Worker's own code: /health names the commit it was deployed from.
  let health;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const response = await get("/health");
    health = response.status === 200 ? await response.json().catch(() => undefined) : undefined;
    if (health?.ok === true && (!expectedCommit || health.commit === expectedCommit)) break;
    if (attempt < attempts) await wait(intervalMs);
  }
  if (health?.ok !== true) found.push("/health does not answer { ok: true }.");
  else if (expectedCommit && health.commit !== expectedCommit) found.push(`/health reports commit ${health.commit ?? "(none)"}, not ${expectedCommit}: the new version is not being served.`);

  // The static files: the studio's page.
  const page = await get("/");
  if (page.status !== 200) found.push(`The site answers ${page.status}, not 200.`);
  else if (!(await page.text()).includes("<html")) found.push("The site's page is not HTML.");

  // The API's routing: a search too short to run is refused by the Worker itself, with a 400 and a reason.
  const search = await get("/v1/courses/search?q=a");
  if (search.status !== 400) found.push(`/v1/courses/search answers ${search.status} to a query it should refuse with 400: the API is not routed to the Worker.`);

  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const origin = (process.env.DEPLOYMENT_URL ?? "").replace(/\/+$/, "");
  if (!/^https:\/\//.test(origin)) {
    console.error("Set DEPLOYMENT_URL to the https origin that was deployed.");
    process.exit(2);
  }
  const found = await problems({ origin, expectedCommit: process.env.EXPECTED_COMMIT || undefined, fetch, wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });
  if (found.length) {
    for (const problem of found) console.error(problem);
    process.exit(1);
  }
  console.log(`${origin} is serving${process.env.EXPECTED_COMMIT ? ` commit ${process.env.EXPECTED_COMMIT}` : ""}: page, health and API routing all answer.`);
}
