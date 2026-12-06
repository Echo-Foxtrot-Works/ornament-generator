import { describe, expect, it } from "vitest";
import { buildFrame, DEFAULT_FRAME, frameContext, planOrnament, polygonArea } from "@ornaments/core";
import { composeHole } from "../compose/hole.ts";
import { OSM_ATTRIBUTION, parseOsmCourse } from "./osm.ts";

// A made-up course in Overpass's `out geom` shape, written in metres from a
// corner and converted to degrees, so the expected distances are easy to read.
const LAT = 45;
const LON = -93;
const at = (east: number, north: number) => ({ lat: LAT + north / 110_540, lon: LON + east / (111_320 * Math.cos((LAT * Math.PI) / 180)) });
const box = (east: number, north: number, size: number) => [at(east - size, north - size), at(east + size, north - size), at(east + size, north + size), at(east - size, north + size), at(east - size, north - size)];
const way = (tags: Record<string, string>, geometry: { lat: number; lon: number }[]) => ({ type: "way", id: 1, tags, geometry });

const response = {
  elements: [
    { type: "way", id: 9, tags: { leisure: "golf_course", name: "Fixture Links" }, center: at(0, 0) },
    // Hole 2 listed before hole 1; hole 1 runs north, hole 2 runs east from beside hole 1's green.
    way({ golf: "hole", ref: "2", par: "3" }, [at(100, 400), at(250, 400)]),
    way({ golf: "hole", ref: "1", par: "4" }, [at(0, 0), at(20, 180), at(0, 360)]),
    // A hole with no ref and no par: numbered 3, par from its length.
    way({ golf: "hole" }, [at(400, 0), at(400, 480)]),
    way({ golf: "green" }, box(0, 362, 12)),
    way({ golf: "green" }, box(252, 400, 10)),
    way({ golf: "tee" }, box(0, -4, 5)),
    way({ golf: "fairway" }, box(15, 180, 30)),
    way({ golf: "bunker" }, box(20, 350, 6)),
    way({ golf: "water_hazard" }, box(175, 425, 15)),
    // Belongs to nobody: 300 m from any hole.
    way({ golf: "bunker" }, box(-300, 200, 6)),
    // Not an area: an open way.
    way({ golf: "bunker" }, [at(0, 100), at(5, 100), at(5, 105)]),
    // A multipolygon green would arrive like this.
    { type: "relation", id: 3, tags: { golf: "bunker", type: "multipolygon" }, members: [{ type: "way", role: "outer", geometry: box(110, 380, 5) }, { type: "way", role: "inner", geometry: box(110, 380, 1) }] },
    // Junk the parser must step over.
    null,
    { type: "node", id: 4, lat: LAT, lon: LON, tags: { golf: "pin" } },
  ],
};

describe("parseOsmCourse", () => {
  const course = parseOsmCourse(response, "Fallback");
  const hole = (number: number) => course.holes.find((candidate) => candidate.number === number)!;

  it("names the course and credits OpenStreetMap", () => {
    expect(course.name).toBe("Fixture Links");
    expect(course.attribution).toBe(OSM_ATTRIBUTION);
    expect(parseOsmCourse({ elements: response.elements.slice(1) }, "Fallback").name).toBe("Fallback");
  });

  it("orders holes by number and fills in what is not tagged", () => {
    expect(course.holes.map((candidate) => [candidate.number, candidate.par])).toEqual([[1, 4], [2, 3], [3, 5]]);
    // 150 m is 164 yards; hole 1 is two legs of about 181 m.
    expect(hole(2).yards).toBe(164);
    expect(hole(1).yards).toBeGreaterThan(390);
    expect(hole(1).yards).toBeLessThan(400);
  });

  it("works in metres with north up, starting each hole at its tee", () => {
    const [tee, , pin] = hole(1).centreline;
    expect(pin!.y - tee!.y).toBeCloseTo(360, 0);
    expect(pin!.x - tee!.x).toBeCloseTo(0, 0);
    const east = hole(2).centreline;
    expect(east[1]!.x - east[0]!.x).toBeCloseTo(150, 0);
  });

  it("gives each area to the hole it lies nearest, and drops strays", () => {
    expect(hole(1).greens).toHaveLength(1);
    expect(hole(1).tees).toHaveLength(1);
    expect(hole(1).fairways).toHaveLength(1);
    expect(hole(1).bunkers).toHaveLength(1);
    expect(hole(2).greens).toHaveLength(1);
    expect(hole(2).water).toHaveLength(1);
    // The multipolygon bunker's outer ring, by hole 2's tee.
    expect(hole(2).bunkers).toHaveLength(1);
    expect(course.holes.flatMap((candidate) => candidate.bunkers)).toHaveLength(2);
    expect(polygonArea(hole(1).greens)).toBeCloseTo(24 * 24, 0);
  });

  it("stands in a green where none is mapped", () => {
    expect(hole(3).greens).toHaveLength(1);
    expect(polygonArea(hole(3).greens)).toBeCloseTo(Math.PI * 100, -1);
  });

  it("gives a repeated hole number the next free one", () => {
    const twice = parseOsmCourse({ elements: [way({ golf: "hole", ref: "1" }, [at(0, 0), at(0, 150)]), way({ golf: "hole", ref: "1" }, [at(50, 0), at(50, 150)])] }, "Two");
    expect(twice.holes.map((candidate) => candidate.number)).toEqual([1, 2]);
  });

  it("says so when a course has no holes mapped, or the response is not what was expected", () => {
    expect(() => parseOsmCourse({ elements: [response.elements[0]] }, "Outline only")).toThrow(/no hole-by-hole layout/);
    expect(() => parseOsmCourse("<html>busy</html>", "Bad")).toThrow(/no hole-by-hole layout/);
    expect(() => parseOsmCourse(null, "Bad")).toThrow(/no hole-by-hole layout/);
  });

  it("produces holes the composition can build", () => {
    const frame = buildFrame(DEFAULT_FRAME);
    for (const candidate of course.holes) {
      const plan = planOrnament(composeHole(candidate, { title: course.name, showYardage: true, trees: true }, frameContext(frame)), DEFAULT_FRAME);
      expect(plan.warnings.filter((warning) => warning.code !== "empty-region"), `hole ${candidate.number}`).toEqual([]);
      expect(plan.pieces.find((piece) => piece.id === "frame")!.polygons).toHaveLength(1);
      expect(plan.pieces.some((piece) => piece.id === "green")).toBe(true);
    }
  });
});
