import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { it } from "vitest";
import { buildFrame, createProjectConfig, DEFAULT_FRAME, defaultParams, exportPackage, frameContext, planOrnament, polygonBounds, type OrnamentPlan, type SetEntry } from "@ornaments/core";
import { golfModule, parseOsmCourse } from "./index.ts";

/**
 * Not a test: a way to render a whole set outside the studio, for a course the studio cannot load yet.
 * It runs only when SET_DIR names a folder holding `course-data.json` (Overpass-shaped elements), and
 * writes a preview sheet, a report and the export package beside it:
 *
 *   SET_DIR=/absolute/path/to/test-sets/flying-horse-north npx vitest run src/render-set.test.ts
 *
 * SET_NAME is the course name engraved on the rim; it defaults to the folder's name, capitalised.
 */
const out = process.env.SET_DIR ?? "";
const name = process.env.SET_NAME ?? basename(out).split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
const colours: Record<string, string> = { back: "#6b4a2e", frame: "#e6cfa3", rim: "#9e2a2b", rough: "#3f7a3c", water: "#3f7fc4", sand: "#e3b93f", green: "#4f9447", tee: "#9e2a2b", lettering: "#ecd9b4" };
const depth: Record<string, number> = { back: 0, frame: 1, accent: 2, rim: 3, crown: 4 };
const d = (polygons: { outer: { x: number; y: number }[]; holes: { x: number; y: number }[][] }[]) => polygons.map((p) => [p.outer, ...p.holes].map((ring) => "M" + ring.map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`).join("L") + "Z").join("")).join("");

function picture(plan: OrnamentPlan): string {
  let svg = "";
  for (const piece of [...plan.pieces].sort((a, b) => depth[a.layer]! - depth[b.layer]!)) {
    const ink = "#3a2414";
    svg += `<path d="${d(piece.polygons)}" fill="${colours[piece.material] ?? "#999"}" fill-rule="evenodd" stroke="#0005" stroke-width="0.2"/>`;
    for (const paint of piece.paints) svg += `<path d="${d(paint.polygons)}" fill="${colours[paint.material] ?? "#999"}" fill-rule="evenodd"/>`;
    if (piece.fills.length) svg += `<path d="${d(piece.fills)}" fill="${ink}" fill-rule="evenodd"/>`;
    svg += piece.scores.map((line) => `<path d="M${line.map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`).join("L")}" fill="none" stroke="${ink}" stroke-width="0.25" opacity="0.8"/>`).join("");
  }
  return svg;
}

it.skipIf(!out)("renders the set", () => {
  const course = parseOsmCourse(JSON.parse(readFileSync(join(out, "course-data.json"), "utf8")), name);
  const params = { ...defaultParams(golfModule.params), courseName: name };
  const frame = { ...DEFAULT_FRAME };
  const context = frameContext(buildFrame(frame));
  const entries: SetEntry[] = golfModule.items(course).map((item) => ({ item, plan: planOrnament(golfModule.compose(course, item, params, context), frame) }));

  const report = [`${course.name}: ${course.holes.length} holes${course.notice ? ` (${course.notice})` : ""}`];
  course.holes.forEach((hole, index) => {
    const plan = entries[index]!.plan;
    const paint = (id: string) => plan.pieces.flatMap((piece) => piece.paints).filter((area) => area.id === id).reduce((total, area) => total + area.polygons.length, 0);
    report.push(`hole ${hole.number} par ${hole.par} ${hole.yards ?? "?"} yds | mapped: ${hole.tees.length} tees ${hole.fairways.length} fairways ${hole.greens.length} greens ${hole.bunkers.length} bunkers ${hole.water.length} water | cut: ${paint("tee")} tees ${paint("green")} greens ${paint("bunker")} bunkers ${paint("water")} water to colour, ${plan.pieces.length} pieces | warnings: ${plan.warnings.map((warning) => warning.message).join(" / ") || "none"}`);
  });
  writeFileSync(join(out, "report.txt"), report.join("\n") + "\n");

  const cell = 112;
  const columns = 6;
  const rows = Math.ceil(entries.length / columns);
  const sheet = entries.map((entry, index) => {
    const bounds = polygonBounds(entry.plan.pieces.flatMap((piece) => piece.polygons));
    return `<g transform="translate(${(index % columns) * cell + cell / 2 - (bounds.minX + bounds.maxX) / 2},${Math.floor(index / columns) * cell + cell / 2 - (bounds.minY + bounds.maxY) / 2})">${picture(entry.plan)}</g>`;
  }).join("");
  writeFileSync(join(out, "preview.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${columns * cell} ${rows * cell}" width="${columns * cell * 3}" height="${rows * cell * 3}"><rect width="100%" height="100%" fill="#1f2a27"/>${sheet}</svg>`);

  const files = exportPackage(entries, { title: name, kerfMm: frame.kerfMm, sheetWidthMm: 300, sheetHeightMm: 300, ...(course.attribution ? { attribution: course.attribution } : {}), project: { ...createProjectConfig(golfModule.id, params), frame } });
  for (const file of files) {
    const path = join(out, "export", file.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.text);
  }
}, 120_000);
