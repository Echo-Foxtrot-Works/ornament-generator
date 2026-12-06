import { describe, expect, it } from "vitest";
import { buildFrame, clipPolygons, DEFAULT_FRAME, frameContext, FRAME_SHAPES, planOrnament, polygonArea, unionPolygons, type Point2D, type Polygon } from "@ornaments/core";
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
    it.each(FRAME_SHAPES)("builds one frame plate with every raised piece resting on it, on a %s", (shape) => {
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
