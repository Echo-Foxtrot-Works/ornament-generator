// The platform's rule: no raw colour in the studio's own component styles; every colour is one of
// its --color-* tokens. (Preview colours live in palette.ts as data, and the Export legend takes the
// file format's colours from core: neither is a style.) Nothing else checks this, so this does.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../apps/generator/src/", import.meta.url));
// The platform's own stylesheet defines the tokens, so it is where raw colours belong.
const VENDORED = "lib/atomm/atomm-design.css";

function files(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** The CSS a file contributes: all of a stylesheet, or a component's style blocks and style attributes. */
export function stylesOf(path, text) {
  if (path.endsWith(".css")) return text;
  const blocks = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1]);
  const attributes = [...text.matchAll(/\sstyle="([^"]*)"/g)].map((match) => match[1]);
  return [...blocks, ...attributes].join("\n");
}

export const rawColours = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "").match(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/g) ?? [];

test("finds raw colours, and not tokens or comments", () => {
  assert.deepEqual(rawColours("a { color: #ff0000; background: rgb(0 0 0 / 0.4); }"), ["#ff0000", "rgb("]);
  assert.deepEqual(rawColours("a { color: var(--color-text-primary); } /* was #fff */ b { color: color-mix(in srgb, var(--color-bg-inverse) 40%, transparent); }"), []);
  assert.equal(stylesOf("x.svelte", `<p style="color:#123456">x</p><style>p { top: 0 }</style>`), "p { top: 0 }\ncolor:#123456");
});

test("the studio's own styles use the platform's colour tokens only", () => {
  const offenders = files(source)
    .filter((path) => /\.(css|svelte)$/.test(path) && relative(source, path) !== VENDORED)
    .flatMap((path) => rawColours(stylesOf(path, readFileSync(path, "utf8"))).map((colour) => `${relative(source, path)}: ${colour}`));
  assert.deepEqual(offenders, []);
});
