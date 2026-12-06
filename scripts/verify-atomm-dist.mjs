// Checks the built Atomm package against what the platform requires of it.
// Run after `npm run build:atomm`; `npm run package:atomm` runs it first.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SDK_URL = "https://static-res.makextool.com/scripts/js/generator-sdk/platform-sdk.js";
const dist = fileURLToPath(new URL("../apps/generator/dist/", import.meta.url));
const problems = [];

function files(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

let all;
try {
  all = files(dist);
} catch {
  console.error("No build found. Run `npm run build:atomm` first.");
  process.exit(1);
}
const name = (path) => relative(dist, path);

// Cloudflare's header file belongs to the public site only. Here it would be one more file in the package, and a sign of a mixed-up build.
if (all.some((path) => name(path) === "_headers")) problems.push("_headers is in the build. That file is for the public site; rebuild with `npm run build:atomm`.");

const pages = all.filter((path) => path.endsWith(".html"));
if (!pages.some((path) => name(path) === "index.html")) problems.push("index.html is missing.");
for (const page of pages) {
  const html = readFileSync(page, "utf8");
  const sdkTags = html.split(`src="${SDK_URL}"`).length - 1;
  if (sdkTags !== 1) problems.push(`${name(page)}: expected the platform SDK script exactly once, found ${sdkTags}. Was this built with VITE_SITE_ENV=atomm?`);
  // Atomm serves the package from a path it chooses, so a URL that starts at the root would miss.
  const rooted = [...html.matchAll(/\b(?:src|href)="(\/[^"/][^"]*)"/g)].map((match) => match[1]);
  if (rooted.length) problems.push(`${name(page)}: root-relative URLs ${rooted.slice(0, 3).join(", ")}. Every URL must be relative.`);
}

// The studio must call a real, public course API: nothing local can be reached from the platform.
const scripts = all.filter((path) => path.endsWith(".js")).map((path) => ({ path, text: readFileSync(path, "utf8") }));
for (const { path, text } of scripts) {
  const local = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])[:/]/.exec(text);
  if (local) problems.push(`${name(path)}: refers to ${local[0]}. A development address was built in.`);
}
// The studio renders after its language is known, so the export slot is in the scripts, not the prerendered page.
if (!scripts.some(({ text }) => text.includes("data-atomm-export-button"))) problems.push("No export slot (data-atomm-export-button) in the build.");
const api = process.env.VITE_COURSE_API_URL;
if (process.argv.includes("--require-api")) {
  if (!api) problems.push("VITE_COURSE_API_URL was not set for this build, so course search would call Atomm's own host and fail.");
  else if (!/^https:\/\/[^/]+$/.test(api)) problems.push(`VITE_COURSE_API_URL must be an HTTPS origin with no path, got ${api}.`);
  else if (!scripts.some(({ text }) => text.includes(api))) problems.push(`The build does not contain ${api}. Rebuild with VITE_COURSE_API_URL set.`);
}

const bytes = all.reduce((sum, path) => sum + statSync(path).size, 0);
if (problems.length) {
  console.error(`Atomm package check failed:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
  process.exit(1);
}
console.log(`Atomm package OK: ${all.length} files, ${(bytes / 1024).toFixed(0)} KB.`);
