import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BUNDLED, licencesText, nestEngineNotice, packageNotice } from "./write-third-party-licenses.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = (path) => JSON.parse(readFileSync(root + path, "utf8"));

test("every runtime dependency of the studio and of core is listed", () => {
  // The things that reach the browser: what the app and the packages it bundles depend on at run time.
  const runtime = [manifest("apps/generator/package.json"), manifest("packages/core/package.json"), manifest("packages/module-golf/package.json")]
    .flatMap((pkg) => Object.keys(pkg.dependencies ?? {}))
    .filter((name) => !name.startsWith("@ornaments/"));
  assert.deepEqual(runtime.filter((name) => !BUNDLED.includes(name)), []);
});

test("each listed package yields a notice with a copyright line", () => {
  for (const name of BUNDLED) {
    const notice = packageNotice(name);
    assert.match(notice.title, new RegExp(`^${name.replace("/", "\\/")} \\d`));
    assert.match(notice.text, /copyright/i, name);
    assert.ok(notice.text.length > 300, name);
  }
});

test("clipper-lib, which ships no licence file, carries the Boost licence it names", () => {
  assert.match(packageNotice("clipper-lib").text, /Angus Johnson/);
  assert.match(packageNotice("clipper-lib").text, /Boost Software License - Version 1\.0/);
});

test("the nesting engine, which is no npm package, brings the notices of what is compiled into it", () => {
  const notice = nestEngineNotice();
  assert.match(notice.text, /sparrow \(MIT, © 2025 Jeroen Gardeyn, KU Leuven\)/);
  assert.match(notice.text, /Mozilla Public License/);
  assert.match(notice.text, /https:\/\/github\.com\/JeroenGar\/sparrow/);
});

test("the file names each work above its licence", () => {
  const text = licencesText([{ title: "thing 1.0.0", licence: "MIT", text: "Copyright someone" }]);
  assert.ok(text.indexOf("thing 1.0.0  (MIT)") < text.indexOf("Copyright someone"));
});
