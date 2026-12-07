import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";
import { polygonArea } from "@ornaments/core";
import type { HoleModel } from "./model.ts";
import { parseOsmCourse } from "./source/osm.ts";

/**
 * Not a test: a check of how well holes are worked out for a course mapped without hole lines, against
 * a course that has them. It runs only when SET_DIR names a folder holding `course-data.json`
 * (Overpass-shaped elements, with `golf=hole` lines), parses that as it is for the truth, parses it again
 * with every hole line taken out, and writes `infer-check.txt` and `infer-check.svg` beside it:
 *
 *   SET_DIR=/absolute/path/to/test-sets/flying-horse-north npx vitest run src/infer-check.test.ts
 *
 * Holes are matched between the two by their green, since the two parses have different origins. The
 * true parse is not cut to a round, so a practice hole is in it; the inferred one is what a person would get.
 */
const out = process.env.SET_DIR ?? "";
/** The same green in both parses: as many corners, and the same area but for the slightly different projection. */
const sameGreen = (a: HoleModel, b: HoleModel) => a.greens[0]!.outer.length === b.greens[0]!.outer.length && Math.abs(polygonArea(a.greens) / polygonArea(b.greens) - 1) < 0.01;
const path = (points: { x: number; y: number }[], dx = 0, dy = 0) => points.map((point) => `${(point.x - dx).toFixed(1)},${(dy - point.y).toFixed(1)}`).join("L");

it.skipIf(!out)("compares inferred holes with mapped ones", () => {
  const raw = JSON.parse(readFileSync(join(out, "course-data.json"), "utf8")) as { elements: { tags?: Record<string, string> }[] };
  const lines = raw.elements.filter((element) => element?.tags?.golf === "hole");
  // Each hole alone, so that the cut to a round and the renumbering of loops do not hide any.
  const others = raw.elements.filter((element) => element?.tags?.golf !== "hole");
  const truth = lines.map((line) => ({ ref: line.tags?.ref ?? "?", tagged: line.tags?.par ?? "-", hole: parseOsmCourse({ elements: [line, ...others] }, "Truth").holes[0]! }));
  const inferred = parseOsmCourse({ elements: others }, "Inferred");

  const rows = ["true ref | par | yards | tees || inferred no | par | yards | tees | fairways | verdict"];
  const used = new Set<HoleModel>();
  let right = 0;
  for (const { ref, tagged, hole } of truth.sort((a, b) => Number(a.ref) - Number(b.ref))) {
    const match = inferred.holes.find((candidate) => sameGreen(candidate, hole));
    if (match) used.add(match);
    const off = match ? (match.yards ?? 0) - (hole.yards ?? 0) : 0;
    const verdict = !match ? "MISSING" : [Math.abs(off) > 25 ? `yards ${off > 0 ? "+" : ""}${off}` : "", match.par !== hole.par ? "par" : "", String(match.number) !== ref ? "number" : ""].filter(Boolean).join(", ") || "ok";
    if (verdict === "ok") right += 1;
    rows.push(`${ref.padStart(8)} | ${String(hole.par)}${tagged === "-" ? "*" : " "} | ${String(hole.yards).padStart(5)} | ${String(hole.tees.length).padStart(4)} || ${(match ? String(match.number) : "-").padStart(11)} | ${match?.par ?? "-"}   | ${String(match?.yards ?? "-").padStart(5)} | ${String(match?.tees.length ?? "-").padStart(4)} | ${String(match?.fairways.length ?? "-").padStart(8)} | ${verdict}`);
  }
  for (const extra of inferred.holes.filter((hole) => !used.has(hole))) rows.push(`       - | -  |     - |    - || ${String(extra.number).padStart(11)} | ${extra.par}   | ${String(extra.yards).padStart(5)} | ${String(extra.tees.length).padStart(4)} | ${String(extra.fairways.length).padStart(8)} | EXTRA`);
  rows.push("", `${truth.length} mapped, ${inferred.holes.length} inferred, ${right} right in every column. * par from length, not tagged.`, `notice: ${inferred.notice ?? "none"}`);
  writeFileSync(join(out, "infer-check.txt"), rows.join("\n") + "\n");
  console.log(rows.join("\n"));

  const points = inferred.holes.flatMap((hole) => [...hole.centreline, ...hole.fairways.flatMap((area) => area.outer), ...hole.tees.flatMap((area) => area.outer)]);
  const [west, east, south, north] = [Math.min(...points.map((point) => point.x)) - 60, Math.max(...points.map((point) => point.x)) + 60, Math.min(...points.map((point) => point.y)) - 60, Math.max(...points.map((point) => point.y)) + 60];
  const size = Math.max(east - west, north - south);
  const fill = (areas: HoleModel["tees"], colour: string) => areas.map((area) => `<path d="M${path(area.outer, west, north)}Z" fill="${colour}"/>`).join("");
  const drawn = inferred.holes.map((hole) => `${fill(hole.fairways, "#a9d69a")}${fill(hole.greens, "#1f7a2e")}${fill(hole.tees, "#c0392b")}<path d="M${path(hole.centreline, west, north)}" fill="none" stroke="#000" stroke-width="2.5"/><text x="${hole.centreline[0]!.x - west + 8}" y="${north - hole.centreline[0]!.y - 8}" font-size="34" font-family="sans-serif" font-weight="bold" fill="#00f">${hole.number}</text>`).join("");
  writeFileSync(join(out, "infer-check.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" data-west="${west}" data-north="${north}"><rect width="100%" height="100%" fill="#fff"/>${drawn}</svg>`);
});
