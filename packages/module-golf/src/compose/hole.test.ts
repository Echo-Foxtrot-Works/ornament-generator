import { describe, expect, it } from "vitest";
import { buildFrame, clipPolygons, DEFAULT_FRAME, frameContext, CLASSIC_SHAPES, offsetPolygons, planOrnament, polygonArea, unionPolygons, type Point2D, type Polygon } from "@ornaments/core";
import type { HoleModel } from "../model.ts";
import { composeHole } from "./hole.ts";

// Course space: metres, north up. Holes here run north from the origin.
const box = (x: number, y: number, halfWidth: number, halfHeight = halfWidth): Polygon => ({ outer: [{ x: x - halfWidth, y: y - halfHeight }, { x: x + halfWidth, y: y - halfHeight }, { x: x + halfWidth, y: y + halfHeight }, { x: x - halfWidth, y: y + halfHeight }], holes: [] });
const hole = (centreline: Point2D[], parts: Partial<HoleModel>): HoleModel => ({ number: 7, par: 3, yards: 100, centreline, tees: [], fairways: [], greens: [], bunkers: [], water: [], ...parts });

// What OpenStreetMap really holds: features drawn where they are, and a hole line that only roughly joins them.
const CASES: Record<string, HoleModel> = {
  "a green mapped 25 m beside the end of a short hole's line": hole([{ x: 0, y: 0 }, { x: 0, y: 97 }], { tees: [box(0, -3, 4)], greens: [box(25, 97, 8)] }),
  "a tee mapped 20 m beside the start": hole([{ x: 0, y: 0 }, { x: 0, y: 100 }], { tees: [box(-20, 0, 4)], greens: [box(0, 100, 8)] }),
  "a dogleg's fairway drawn 75 m off the straight line between tee and green": hole([{ x: 0, y: 0 }, { x: 0, y: 300 }], { par: 4, tees: [box(0, -3, 4)], greens: [box(0, 300, 9)], fairways: [box(75, 150, 15, 100)] }),
  "two tees and a second green beyond the first": hole([{ x: 0, y: 0 }, { x: 0, y: 150 }], { tees: [box(0, 0, 4), box(-18, 12, 4)], greens: [box(0, 150, 8), box(10, 190, 7)] }),
  // Torrey Pines South's first hole: the speck of fairway between the two would otherwise be an island.
  "two bunkers side by side at the fairway's edge": hole([{ x: 0, y: 0 }, { x: 0, y: 400 }], { par: 4, tees: [box(0, -3, 4)], greens: [box(0, 400, 9)], fairways: [box(0, 220, 18, 150)], bunkers: [box(-17, 250, 5), box(-17, 262.5, 5)] }),
  "everything off the line at once": hole([{ x: 0, y: 0 }, { x: 0, y: 120 }], { tees: [box(15, -5, 4)], greens: [box(-22, 125, 8)], fairways: [box(30, 60, 8, 25)], bunkers: [box(-30, 55, 5)] }),
};

describe("composeHole with features off the hole's line", () => {
  describe.each(Object.entries(CASES))("%s", (_name, model) => {
    it.each(CLASSIC_SHAPES)("builds one frame plate with every raised piece resting on it, on a %s", (shape) => {
      const config = { ...DEFAULT_FRAME, shape };
      const plan = planOrnament(composeHole(model, { title: "Test", showYardage: true, trees: true }, frameContext(buildFrame(config))), config);
      expect(plan.warnings.map((warning) => `${warning.code}:${warning.regionId ?? ""}`)).toEqual([]);
      const plate = plan.pieces.find((piece) => piece.id === "frame")!;
      expect(plate.polygons).toHaveLength(1);

      const frameLevel = unionPolygons(...plan.pieces.filter((piece) => piece.layer === "frame").map((piece) => piece.polygons));
      const raised = plan.pieces.filter((piece) => piece.layer === "accent");
      expect(raised.filter((piece) => piece.id.startsWith("green")).length).toBe(model.greens.length);
      expect(raised.filter((piece) => piece.id.startsWith("tee")).length).toBe(model.tees.length);
      for (const piece of raised) {
        const resting = polygonArea(clipPolygons(piece.polygons, frameLevel, "intersection")) / polygonArea(piece.polygons);
        expect(resting, piece.id).toBeGreaterThan(0.95);
      }
    });
  });
});

// The artwork box bounds the window but the window does not fill it. A dogleg stands with its tee and
// green well to one side, and the top corner of the box lies under the ring of a disc or a hexagon.
describe("composeHole keeps the green in the window", () => {
  /** A strip of fairway from one point to another. */
  const strip = (from: Point2D, to: Point2D, half: number): Polygon => {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const side = { x: (-(to.y - from.y) / length) * half, y: ((to.x - from.x) / length) * half };
    return { outer: [{ x: from.x - side.x, y: from.y - side.y }, { x: to.x - side.x, y: to.y - side.y }, { x: to.x + side.x, y: to.y + side.y }, { x: from.x + side.x, y: from.y + side.y }], holes: [] };
  };
  /** 220 m north, then a turn of `degrees` to the right (left when negative) and 160 m more. */
  const dogleg = (degrees: number): HoleModel => {
    const corner = { x: 0, y: 220 };
    const turn = (degrees * Math.PI) / 180;
    const pin = { x: corner.x + 160 * Math.sin(turn), y: corner.y + 160 * Math.cos(turn) };
    return hole([{ x: 0, y: 0 }, corner, pin], { par: 4, yards: 415, tees: [box(0, -3, 4)], greens: [box(pin.x, pin.y, 9)], fairways: [strip({ x: 0, y: 60 }, corner, 14), strip(corner, { x: corner.x + 130 * Math.sin(turn), y: corner.y + 130 * Math.cos(turn) }, 14)] });
  };

  describe.each([60, -60, 90, -90, 110, -110])("a dogleg of %i degrees", (degrees) => {
    it.each(CLASSIC_SHAPES)("shows the whole green and its apron on a %s", (shape) => {
      const config = { ...DEFAULT_FRAME, shape };
      const frame = buildFrame(config);
      const design = composeHole(dogleg(degrees), { title: "Test", showYardage: true, trees: true }, frameContext(frame));
      const plan = planOrnament(design, config);
      expect(plan.warnings.map((warning) => `${warning.code}:${warning.regionId ?? ""}`)).toEqual([]);
      expect(plan.pieces.find((piece) => piece.id === "frame")!.polygons).toHaveLength(1);

      const green = plan.pieces.filter((piece) => piece.id === "green");
      expect(green).toHaveLength(1);
      // The piece is all of what was drawn, but for its corners, which the cut rounds; and the grass around it shows too. The apron is 1.2 mm.
      expect(polygonArea(green[0]!.polygons) / polygonArea(design.regions.find((region) => region.id === "green")!.polygons)).toBeGreaterThan(0.98);
      expect(polygonArea(clipPolygons(offsetPolygons(green[0]!.polygons, 1.15), frame.window, "difference"))).toBeLessThan(1e-3);
    });
  });
});
