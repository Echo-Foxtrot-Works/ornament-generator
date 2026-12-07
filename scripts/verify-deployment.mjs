// Checks that a deployment is really serving: the studio's page, and the course API behind it, at the
// commit that was just deployed. Run by CI after `wrangler deploy`:
//
//   DEPLOYMENT_URL=https://ornaments.echofoxtrot.works EXPECTED_COMMIT=<sha> node scripts/verify-deployment.mjs
//
// A new version takes a moment to reach every Cloudflare location, so the commit is waited for, not
// asked for once. Nothing here calls the map services: the API is probed with a request it refuses.
//
// Cloudflare's bot protection can refuse a CI runner outright: every path answers 403 before the site is
// reached, as the first deploy from GitHub found. That says nothing about the deployment, so it is
// reported as a warning ("could not check") and not as a failure, which would also stop the Atomm
// package being built for a deploy that worked.
import { fileURLToPath } from "node:url";

/** Whether an answer is Cloudflare turning the caller away, rather than the site answering. */
async function refused(response) {
  if (response.status !== 403 && response.status !== 429 && response.status !== 503) return false;
  if (response.headers?.get?.("cf-mitigated")) return true;
  const text = await response.text().catch(() => "");
  return /challenge-platform|cf-chl|Just a moment|you have been blocked|Attention Required/i.test(text);
}

/**
 * What is wrong with the deployment at `origin`: `problems` is a list of sentences, empty when nothing
 * is. `blocked` is true when Cloudflare refused this caller on every path, so nothing could be checked;
 * `problems` is then empty too. `fetch` and `wait` are passed in so a test can stand in for the network
 * and the clock.
 */
export async function inspect({ origin, expectedCommit, fetch, wait, attempts = 30, intervalMs = 5_000 }) {
  const problems = [];
  const get = async (path) => {
    try {
      return await fetch(`${origin}${path}`, { headers: { "cache-control": "no-cache", "user-agent": "ornament-generator-deploy-check/1 (+https://github.com/Echo-Foxtrot-Works/ornament-generator)" } });
    } catch (error) {
      return { status: 0, text: () => Promise.resolve(String(error)), json: () => Promise.reject(error) };
    }
  };

  // Turned away at the door: the same answer on every path, and no amount of waiting changes it.
  const first = await get("/health");
  if (await refused(first.clone?.() ?? first)) {
    const others = await Promise.all(["/", "/v1/courses/search?q=a"].map(async (path) => refused(await get(path))));
    if (others.every(Boolean)) return { problems, blocked: true };
  }

  // The Worker's own code: /health names the commit it was deployed from.
  let health;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const response = attempt === 1 ? first : await get("/health");
    health = response.status === 200 ? await response.json().catch(() => undefined) : undefined;
    if (health?.ok === true && (!expectedCommit || health.commit === expectedCommit)) break;
    if (attempt < attempts) await wait(intervalMs);
  }
  if (health?.ok !== true) problems.push("/health does not answer { ok: true }.");
  else if (expectedCommit && health.commit !== expectedCommit) problems.push(`/health reports commit ${health.commit ?? "(none)"}, not ${expectedCommit}: the new version is not being served.`);

  // The static files: the studio's page.
  const page = await get("/");
  if (page.status !== 200) problems.push(`The site answers ${page.status}, not 200.`);
  else if (!(await page.text()).includes("<html")) problems.push("The site's page is not HTML.");

  // The API's routing: a search too short to run is refused by the Worker itself, with a 400 and a reason.
  const search = await get("/v1/courses/search?q=a");
  if (search.status !== 400) problems.push(`/v1/courses/search answers ${search.status} to a query it should refuse with 400: the API is not routed to the Worker.`);

  return { problems, blocked: false };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const origin = (process.env.DEPLOYMENT_URL ?? "").replace(/\/+$/, "");
  if (!/^https:\/\//.test(origin)) {
    console.error("Set DEPLOYMENT_URL to the https origin that was deployed.");
    process.exit(2);
  }
  const commit = process.env.EXPECTED_COMMIT || undefined;
  const { problems, blocked } = await inspect({ origin, expectedCommit: commit, fetch, wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });
  if (blocked) {
    // `::warning::` puts it on the run's summary page in GitHub Actions; elsewhere it is just a line of text.
    console.log(`::warning title=Deployment not checked::Cloudflare's bot protection refused every request from this machine to ${origin}, so the deployment could not be checked from here. wrangler reported the upload as done. To have this check run, let this caller through in the zone's security settings (Bot Fight Mode, or a WAF rule that skips it).`);
  } else if (problems.length) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  } else {
    console.log(`${origin} is serving${commit ? ` commit ${commit}` : ""}: page, health and API routing all answer.`);
  }
}
