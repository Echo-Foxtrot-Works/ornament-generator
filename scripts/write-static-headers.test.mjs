// Run with `npm run test:scripts`. (`node --test scripts/` does not work on Node 22: it takes a directory for a file.)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { contentSecurityPolicy, foreignScripts, headersFile, inlineScriptHashes } from "./write-static-headers.mjs";

const sha = (text) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

// The shape of a built page: an external script, the bootstrap SvelteKit inlines, and a second inline script.
const bootstrap = `
				{
					__sveltekit_abc = { base: new URL(".", location).pathname.slice(0, -1) };
					import("./_app/immutable/entry/start.js").then((kit) => kit.start());
				}
			`;
const second = 'window.ready = "<yes>";';
const page = `<!doctype html>
<html>
  <head>
    <script async src="./_app/immutable/entry/early.js"></script>
    <script type="application/json">{"not":"run"}</script>
    <script type="module">${second}</script>
  </head>
  <body>
    <div><script>${bootstrap}</script></div>
  </body>
</html>`;

test("lists exactly the hashes of the inline scripts", () => {
  const hashes = inlineScriptHashes(page);
  assert.deepEqual(hashes, [sha(second), sha(bootstrap)]);

  const policy = contentSecurityPolicy(hashes);
  const scriptSrc = policy.split("; ").find((directive) => directive.startsWith("script-src "));
  assert.equal(scriptSrc, `script-src 'self' 'wasm-unsafe-eval' ${sha(second)} ${sha(bootstrap)}`);
  // Hashes are the only way an inline script gets in, and they appear nowhere else.
  assert.equal(policy.match(/'sha256-/g).length, 2);
  assert.ok(!scriptSrc.includes("'unsafe-inline'"));
  // The nesting engine is WebAssembly: compiling it is allowed, JavaScript's eval is not.
  assert.ok(!scriptSrc.split(" ").includes("'unsafe-eval'"));
});

test("hashes the text exactly as written", () => {
  // A value computed independently (openssl dgst -sha256 -binary | base64), as a check on the encoding itself.
  assert.deepEqual(inlineScriptHashes("<script>alert(1)</script>"), ["'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='"]);
  assert.notDeepEqual(inlineScriptHashes("<script> alert(1)</script>"), inlineScriptHashes("<script>alert(1)</script>"));
  assert.deepEqual(inlineScriptHashes('<SCRIPT TYPE="text/javascript">alert(1)</SCRIPT >'), [sha("alert(1)")]);
});

test("a page with no inline script allows none", () => {
  assert.deepEqual(inlineScriptHashes('<script src="a.js"></script><script src=b.js></script><script></script>'), []);
  assert.ok(contentSecurityPolicy([]).includes("script-src 'self' 'wasm-unsafe-eval';"));
});

test("allows what the studio needs and nothing wider", () => {
  const directives = contentSecurityPolicy([]).split("; ");
  for (const expected of ["default-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "connect-src 'self'", "object-src 'none'", "frame-src 'none'", "base-uri 'self'", "frame-ancestors 'none'"]) {
    assert.ok(directives.includes(expected), expected);
  }
});

test("writes one policy for all pages, and a long cache time for hashed files only", () => {
  const other = "<script>other()</script>";
  const file = headersFile([page, other, page]);
  const rules = file.split("\n").filter((line) => line.startsWith("/"));
  assert.deepEqual(rules, ["/*", "/_app/immutable/*"]);
  const [all, immutable] = file.split("/_app/immutable/*");
  assert.equal(all.match(/Content-Security-Policy:/g).length, 1);
  assert.equal(all.match(/'sha256-/g).length, 3);
  for (const header of ["X-Content-Type-Options: nosniff", "Referrer-Policy: ", "Permissions-Policy: ", "Strict-Transport-Security: max-age="]) assert.ok(all.includes(`  ${header}`), header);
  // A Cache-Control on every path would make the pages themselves cacheable for a year.
  assert.ok(!all.includes("Cache-Control"));
  assert.match(immutable, /^\n {2}Cache-Control: public, max-age=31536000, immutable\n/);
});

test("refuses a policy line Cloudflare would silently drop", () => {
  const many = Array.from({ length: 40 }, (_, index) => `<script>s(${index})</script>`).join("");
  assert.throws(() => headersFile([many]), /ignores lines over 2000/);
});

test("notices a script from another site", () => {
  assert.deepEqual(foreignScripts(page), []);
  assert.deepEqual(foreignScripts('<script async src="https://static.example/sdk.js"></script><script src="//cdn.example/x.js"></script><script src="/own.js"></script>'), ["https://static.example/sdk.js", "//cdn.example/x.js"]);
});
