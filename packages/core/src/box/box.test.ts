import { describe, expect, it } from "vitest";
import { exportPackage } from "../export/package.ts";
import { ornamentSvg } from "../export/ornament-svg.ts";
import { materialSheets } from "../export/sheets.ts";
import { boxEntry } from "../export/package.ts";
import { circle, pointInPolygons, polygonBounds, rectangle, solid } from "../geometry/shapes.ts";
import type { LidArtwork } from "../module/contract.ts";
import { planOrnament } from "../ornament/stack.ts";
import { DEFAULT_FRAME } from "../project/config.ts";
import { boxContents, boxLayout, planBox, type BoxPiece, type BoxPlan } from "./box.ts";

const T = 3;
const contents = { count: 18, widthMm: 96, heightMm: 99, eachMm: 9 };

/** Whether a piece, standing where its pose puts it, holds a point of the box's space. */
function holds(piece: BoxPiece, thickness: number, x: number, y: number, z: number): boolean {
  const { pose } = piece;
  const within = (value: number, from: number) => value > from && value < from + thickness;
  if (pose.plane === "xy") return within(z, pose.z) && pointInPolygons({ x: x - pose.x, y: y - pose.y }, piece.polygons);
  if (pose.plane === "xz") return within(y, pose.y) && pointInPolygons({ x: x - pose.x, y: pose.z - z }, piece.polygons);
  return within(x, pose.x) && pointInPolygons({ x: y - pose.y, y: pose.z - z }, piece.polygons);
}

/** Sample points through the whole box, off any round number so none lies on an edge. */
function* samples(plan: BoxPlan, step: number): Generator<[number, number, number]> {
  const { widthMm, depthMm, heightMm } = plan.layout.outer;
  for (let x = 0.31; x < widthMm; x += step) for (let y = 0.37; y < depthMm; y += step) for (let z = 0.41; z < heightMm; z += step) yield [x, y, z];
}

describe("boxLayout", () => {
  it("splits a tall set into stacks side by side", () => {
    const layout = boxLayout(contents, T);
    expect(layout.stacks).toBe(2);
    expect(layout.perStack).toBe(9);
    // Two wells and the divider between them.
    expect(layout.inner.widthMm).toBeCloseTo(2 * (96 + 3) + T);
    expect(layout.inner.heightMm).toBeGreaterThan(9 * 9 + T);
    expect(layout.lid.widthMm).toBeGreaterThan(layout.outer.widthMm);
  });

  it("keeps a short set in one stack", () => {
    expect(boxLayout({ ...contents, count: 9 }, T).stacks).toBe(1);
  });

  it("measures real ornaments, hanger included", () => {
    const plan = planOrnament({ regions: [], engravings: [], texts: [] }, DEFAULT_FRAME);
    const measured = boxContents([plan, plan], DEFAULT_FRAME.thicknessMm);
    expect(measured.count).toBe(2);
    expect(measured.widthMm).toBeCloseTo(DEFAULT_FRAME.sizeMm, 0);
    expect(measured.heightMm).toBeGreaterThan(DEFAULT_FRAME.sizeMm + 3);
    // A back plate and a frame plate.
    expect(measured.eachMm).toBe(2 * DEFAULT_FRAME.thicknessMm);
  });
});

describe("planBox", () => {
  it.each([[18, 3], [9, 3], [36, 3], [18, 6], [18, 1.5]])("gives every part of the shell to exactly one piece (%i ornaments, %f mm sheet)", (count, thickness) => {
    const plan = planBox(boxLayout({ ...contents, count, eachMm: 3 * thickness }, thickness), thickness);
    const body = plan.pieces.filter((piece) => !piece.id.startsWith("lid"));
    const { widthMm: w, depthMm: d, heightMm: h } = plan.layout.outer;
    const dividers = body.filter((piece) => piece.id.startsWith("divider"));
    expect(dividers).toHaveLength(plan.layout.stacks - 1);
    let shell = 0;
    for (const [x, y, z] of samples(plan, Math.max(2.3, thickness * 0.77))) {
      const owners = body.filter((piece) => holds(piece, thickness, x, y, z)).map((piece) => piece.id);
      const inShell = x < thickness || x > w - thickness || y < thickness || y > d - thickness || z < thickness;
      if (inShell) {
        shell += 1;
        expect(owners, `at ${x}, ${y}, ${z}`).toHaveLength(1);
      } else {
        // Inside there is nothing but a divider, and under the lid's lip not even that.
        expect(owners.every((id) => id.startsWith("divider")), `at ${x}, ${y}, ${z}: ${owners.join()}`).toBe(true);
        expect(owners.length).toBeLessThanOrEqual(1);
        if (z > h - thickness) expect(owners).toHaveLength(0);
      }
    }
    expect(shell).toBeGreaterThan(1000);
  });

  it("cuts every piece in one part", () => {
    const plan = planBox(boxLayout(contents, T), T, { title: "Pine Hollow" });
    for (const piece of plan.pieces) expect(piece.polygons, piece.id).toHaveLength(1);
    // Only the rim, and the panels a divider's tab goes through, have a hole.
    expect(plan.pieces.filter((piece) => piece.polygons[0]!.holes.length).map((piece) => piece.id)).toEqual(["base", "back", "front", "lid-rim"]);
  });

  it("makes a lip that drops into the box and a lid that covers it", () => {
    const plan = planBox(boxLayout(contents, T), T);
    const size = (id: string) => {
      const bounds = polygonBounds(plan.pieces.find((piece) => piece.id === id)!.polygons);
      return { width: bounds.maxX - bounds.minX, depth: bounds.maxY - bounds.minY };
    };
    expect(size("lid-lip").width).toBeLessThan(plan.layout.inner.widthMm);
    expect(size("lid-lip").depth).toBeLessThan(plan.layout.inner.depthMm);
    expect(size("lid").width).toBeGreaterThan(plan.layout.outer.widthMm);
    expect(size("lid-rim")).toEqual(size("lid"));
  });

  it("puts the module's artwork on the lid, trimmed to its area, and the name on the rim", () => {
    const layout = boxLayout(contents, T);
    const artwork: LidArtwork = {
      paints: [
        { id: "inside", material: "green", polygons: [solid(circle({ x: 0, y: 0 }, 10))] },
        { id: "across", material: "water", polygons: [solid(rectangle(layout.art.widthMm / 2 - 5, -5, layout.art.widthMm / 2 + 50, 5))] },
        { id: "outside", material: "sand", polygons: [solid(circle({ x: 0, y: 500 }, 10))] },
      ],
      engravings: [
        { id: "line", kind: "line", paths: [[{ x: -1000, y: 0 }, { x: 1000, y: 0 }]] },
        { id: "dot", kind: "fill", paths: [circle({ x: 20, y: 0 }, 2)] },
      ],
      materials: { lid: "frame", rim: "rim", box: "rough" },
    };
    const plan = planBox(layout, T, { title: "Pine Hollow", artwork });
    const [lid, rim] = plan.lid;
    expect(lid!.material).toBe("frame");
    expect(rim!.material).toBe("rim");
    expect(plan.pieces.find((piece) => piece.id === "base")!.material).toBe("rough");
    expect(lid!.paints.map((paint) => paint.id)).toEqual(["inside", "across"]);
    // Nothing drawn reaches under the rim.
    const window = polygonBounds(rim!.polygons.map((polygon) => solid(polygon.holes[0]!)));
    const drawn = polygonBounds([...lid!.paints.flatMap((paint) => paint.polygons), ...lid!.fills, ...lid!.scores.map((line) => solid(line))]);
    expect(drawn.minX).toBeGreaterThan(window.minX);
    expect(drawn.maxX).toBeLessThan(window.maxX);
    expect(drawn.minY).toBeGreaterThan(window.minY);
    expect(drawn.maxY).toBeLessThan(window.maxY);
    expect(lid!.fills).toHaveLength(1);
    // The name is on the rim's foot, and nowhere near its edges.
    expect(rim!.texts.map((text) => text.text)).toEqual(["Pine Hollow"]);
    const letters = polygonBounds(rim!.fills);
    expect(letters.minY).toBeGreaterThan(window.maxY);
    expect(letters.maxY).toBeLessThan(layout.lid.depthMm / 2);
    expect(plan.warnings).toEqual([]);
  });

  it("shrinks a long name to the rim and reports a character it cannot draw", () => {
    const layout = boxLayout({ ...contents, count: 9 }, T);
    const plan = planBox(layout, T, { title: "The Royal and Ancient Golf Club of Saint Andrews 高" });
    const letters = polygonBounds(plan.lid[1]!.fills);
    expect(letters.maxX - letters.minX).toBeLessThan(layout.lid.widthMm - 14);
    expect(plan.warnings.map((warning) => warning.code)).toEqual(["missing-glyphs"]);
  });
});

describe("a box in the export", () => {
  const ornament = planOrnament({ regions: [], engravings: [], texts: [{ id: "title", layer: "frame", role: "title", text: "Pine" }] }, DEFAULT_FRAME);
  const entries = [1, 2, 3].map((number) => ({ item: { id: `hole-${number}`, label: `Hole ${number}` }, plan: ornament }));
  const box = planBox(boxLayout(boxContents([ornament], T), T), T, { title: "Pine Hollow" });
  const options = { title: "Pine Hollow", kerfMm: 0.15, sheetWidthMm: 300, sheetHeightMm: 200 };

  it("packs each panel on its own, so the box fits ordinary stock", () => {
    const sheets = materialSheets([boxEntry(box)], options);
    expect(sheets.some((sheet) => sheet.oversized)).toBe(false);
    expect(sheets.reduce((total, sheet) => total + sheet.pieceCount, 0)).toBe(box.pieces.length);
  });

  it("draws the box as one file, in rows no wider than the stock", () => {
    const size = (svg: string) => /width="([\d.]+)mm" height="([\d.]+)mm"/.exec(svg)!.slice(1).map(Number) as [number, number];
    const [rowWidth, rowHeight] = size(ornamentSvg(box, { kerfMm: 0.15 }));
    const [width, height] = size(ornamentSvg(box, { kerfMm: 0.15, wrapMm: 300 }));
    expect(rowWidth).toBeGreaterThan(600);
    expect(width).toBeLessThanOrEqual(300);
    expect(height).toBeGreaterThan(rowHeight * 2);
    // The same pieces either way.
    expect(ornamentSvg(box, { kerfMm: 0.15, wrapMm: 300 }).match(/<g /g)).toHaveLength(box.pieces.length);
  });

  it("adds the box's own files and says how to build it", () => {
    const without = exportPackage(entries, options);
    const files = exportPackage(entries, { ...options, box });
    const added = files.filter((file) => file.path.startsWith("box/"));
    expect(added.length).toBeGreaterThan(0);
    expect(without.some((file) => file.path.startsWith("box/"))).toBe(false);
    expect(files.find((file) => file.path === "README.txt")!.text).toContain("Assembling the box");
    expect(without.find((file) => file.path === "README.txt")!.text).not.toContain("Assembling the box");
    for (const file of added) {
      expect(file.text).not.toContain("<text");
      expect(file.text).toContain("#FE0002");
    }
    // The set's sheets hold the box too.
    const cut = (list: typeof files) => list.filter((file) => file.path.startsWith("sheets/")).reduce((total, file) => total + (file.text.match(/<g /g) ?? []).length, 0);
    expect(cut(files) - cut(without)).toBe(box.pieces.length);
  });
});
