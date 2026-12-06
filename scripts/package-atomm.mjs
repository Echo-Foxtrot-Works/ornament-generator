// Zips the built Atomm package for upload: ornament-generator-atomm-v<version>.zip in the repo root.
// Run through `npm run package:atomm`, which builds and verifies first.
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
console.log(`${output}: ${Object.keys(entries).length} files, ${(archive.length / 1024).toFixed(0)} KB.`);
