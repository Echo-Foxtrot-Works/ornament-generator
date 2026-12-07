// Zips the built Atomm package for upload: ornament-generator-atomm-v<version>.zip in the repo root,
// with its checksum beside it. Run through `npm run package:atomm`, which builds and verifies first.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(root, "apps/generator/dist");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

function files(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

// Forward slashes whatever the platform, and a fixed date, so the same build always zips to the same bytes.
const entries = Object.fromEntries(files(dist).sort().map((path) => [relative(dist, path).split("\\").join("/"), [readFileSync(path), { mtime: new Date("2026-01-01T00:00:00Z") }]]));
const archive = zipSync(entries, { level: 9 });
const output = `ornament-generator-atomm-v${version}.zip`;
writeFileSync(join(root, output), archive);
// Beside it, its checksum in the form `sha256sum --check` reads: the release workflow checks the zip it
// downloads against this before publishing it.
const digest = createHash("sha256").update(archive).digest("hex");
writeFileSync(join(root, `${output}.sha256`), `${digest}  ${output}\n`);
console.log(`${output}: ${Object.keys(entries).length} files, ${(archive.length / 1024).toFixed(0)} KB, sha256 ${digest}.`);
