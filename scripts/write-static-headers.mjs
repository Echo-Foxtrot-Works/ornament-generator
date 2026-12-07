// Writes apps/generator/dist/_headers: the security headers Cloudflare's static-assets
// binding puts on the public site's files. Runs at the end of the generator's build.
//
//   node scripts/write-static-headers.mjs           write it (the Atomm build gets none)
//   node scripts/write-static-headers.mjs --check   fail unless dist has one that covers its pages
//
// The Content-Security-Policy cannot be a fixed string. SvelteKit starts the app from an
// inline <script> whose text changes with every build (it carries the build's version and
// the hashed file names), and the policy allows an inline script only by the hash of its
// exact text. So the hashes are taken from the built pages, not written down here.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Cloudflare ignores a `_headers` line longer than this, which would silently drop the policy. */
const MAX_LINE_LENGTH = 2000;

// Script types a browser runs. Anything else (application/json, importmap, ...) is data to it.
const RUNS = /^(?:|module|(?:text|application)\/(?:java|ecma)script)$/;

function attribute(attributes, name) {
  const match = new RegExp(`(?:^|\\s)${name}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]*)))?(?=\\s|$)`, "i").exec(attributes);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : undefined;
}

/** Every <script> in a page: its `src` if it has one, otherwise its text exactly as written. */
function scripts(html) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].map(([, attributes, text]) => ({
    src: attribute(attributes, "src"),
    type: (attribute(attributes, "type") ?? "").trim().toLowerCase(),
    text,
  }));
}

/**
 * The CSP source for each inline script a browser would run in `html`, in page order,
 * without repeats. The hash is over the text between the tags, byte for byte: one changed
 * space and the browser refuses the script.
 */
export function inlineScriptHashes(html) {
  const hashes = scripts(html)
    .filter((script) => script.src === undefined && RUNS.test(script.type) && script.text.length > 0)
    .map((script) => `'sha256-${createHash("sha256").update(script.text, "utf8").digest("base64")}'`);
  return [...new Set(hashes)];
}

/** Scripts a page loads from another site, which `script-src 'self'` would block. */
export function foreignScripts(html) {
  return scripts(html).flatMap((script) => (script.src !== undefined && /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(script.src) ? [script.src] : []));
}

/** The policy for the public site, allowing the inline scripts with these hashes and no others. */
export function contentSecurityPolicy(hashes) {
  return [
    "default-src 'self'",
    // The studio's own files, including the chunks it imports as it goes and the nesting worker, and the
    // inline bootstrap by hash. 'wasm-unsafe-eval' lets the nesting engine's WebAssembly be compiled; it
    // does not allow JavaScript's eval. Without it sheets are still packed, by bounding boxes.
    ["script-src 'self' 'wasm-unsafe-eval'", ...hashes].join(" "),
    // Svelte sets style attributes at run time; there is no way to hash those.
    "style-src 'self' 'unsafe-inline'",
    // Cut sheets are shown as data:image/svg+xml; blob: is for images made in the page.
    "img-src 'self' data: blob:",
    // The course API is on the same origin. Nothing else is called.
    "connect-src 'self'",
    // System fonts only.
    "font-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // The public site is not meant to be embedded. The copy inside Atomm is a separate build, served by Atomm.
    "frame-ancestors 'none'",
  ].join("; ");
}

/** The `_headers` file for a site made of these pages. */
export function headersFile(pages) {
  const hashes = [...new Set(pages.flatMap(inlineScriptHashes))];
  const lines = [
    "# Written by scripts/write-static-headers.mjs after each public build. Do not edit: the",
    "# script-src hashes are those of the inline scripts in this build's pages.",
    "/*",
    `  Content-Security-Policy: ${contentSecurityPolicy(hashes)}`,
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: strict-origin-when-cross-origin",
    "  Permissions-Policy: accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
    "  Strict-Transport-Security: max-age=31536000",
    "",
    "# Every file in here has a hash of its contents in its name, so it never changes.",
    "/_app/immutable/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "",
  ];
  const long = lines.find((line) => line.trim().length > MAX_LINE_LENGTH);
  if (long) throw new Error(`A _headers line is ${long.trim().length} characters; Cloudflare ignores lines over ${MAX_LINE_LENGTH}. It starts: ${long.trim().slice(0, 60)}`);
  return lines.join("\n");
}

function htmlFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return htmlFiles(path);
    return name.endsWith(".html") ? [path] : [];
  });
}

function main() {
  const dist = fileURLToPath(new URL("../apps/generator/dist/", import.meta.url));
  const target = join(dist, "_headers");
  const check = process.argv.includes("--check");
  const fail = (message) => {
    console.error(message);
    process.exit(1);
  };

  let files;
  try {
    files = htmlFiles(dist).sort();
  } catch {
    return fail("No build found in apps/generator/dist. Run `npm run build` first.");
  }
  if (!files.length) return fail("apps/generator/dist has no HTML pages. Run `npm run build` first.");
  const pages = files.map((path) => ({ name: relative(dist, path), html: readFileSync(path, "utf8") }));

  if (check) {
    // Before a deploy: the dist about to be published must be a public build with its headers.
    if (!existsSync(target)) return fail("apps/generator/dist has no _headers file, so the site would be published without its security headers. Is this the Atomm build? Run `npm run build` with VITE_SITE_ENV=production.");
    const written = readFileSync(target, "utf8");
    const policy = /^\s*Content-Security-Policy:(.*)$/im.exec(written)?.[1] ?? "";
    const missing = pages.flatMap((page) => inlineScriptHashes(page.html).filter((hash) => !policy.split(/\s+|;/).includes(hash)).map(() => page.name));
    if (missing.length) return fail(`dist/_headers does not match this build: an inline script in ${[...new Set(missing)].join(", ")} is not in its policy and would be blocked. Run \`npm run build\` again.`);
    console.log(`Static headers OK: dist/_headers covers the inline scripts of ${pages.length} page${pages.length === 1 ? "" : "s"}.`);
    return undefined;
  }

  // The Atomm package is uploaded to Atomm and served by it: a _headers file there is one more
  // file in the package and does nothing, and this policy would block the platform's SDK script.
  if (process.env.VITE_SITE_ENV === "atomm") {
    rmSync(target, { force: true });
    console.log("Static headers: none for the Atomm build.");
    return undefined;
  }
  const foreign = pages.flatMap((page) => foreignScripts(page.html).map((src) => `${page.name} loads ${src}`));
  if (foreign.length) return fail(`This build loads a script from another site, which the public site's policy would block: ${foreign.join("; ")}. If this is the Atomm build, it needs VITE_SITE_ENV=atomm and gets no headers.`);

  const text = headersFile(pages.map((page) => page.html));
  writeFileSync(target, text);
  const hashes = pages.flatMap((page) => inlineScriptHashes(page.html));
  console.log(`Static headers: wrote dist/_headers for ${pages.length} page${pages.length === 1 ? "" : "s"}, ${new Set(hashes).size} inline script hash${new Set(hashes).size === 1 ? "" : "es"}.`);
  return undefined;
}

// Only when run as a script: the test imports the functions above.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
