import { describe, expect, it } from "vitest";
import { boxLayout, clipPolygons, evenOddPolygons, planBox, polygonArea, polygonBounds, type LidArtwork, type LidContext, type Polygon } from "@ornaments/core";
import { golfModule } from "../index.ts";
import type { CourseModel, HoleModel } from "../model.ts";
import { proceduralCourse } from "../source/procedural.ts";
import { composeCourseLid, routedHoles } from "./lid.ts";

const wide: LidContext = { widthMm: 190, heightMm: 84 };
const square: LidContext = { widthMm: 88, heightMm: 78 };
const SEEDS = [1, 7, 42, 1225, 9999];
/** The shapes one engraving of the lid outlines or fills. */
const shapesOf = (lid: LidArtwork, id: string): Polygon[] => evenOddPolygons(lid.engravings.find((engraving) => engraving.id === id)?.paths ?? []);
const AREAS = ["fairways", "greens", "bunkers", "water"];

const square20 = (x: number, y: number, half = 10): Polygon => ({ outer: [{ x: x - half, y: y - half }, { x: x + half, y: y - half }, { x: x + half, y: y + half }, { x: x - half, y: y + half }], holes: [] });
/** A hole on a shared plane, played from `tee` to `pin`, with a fairway between. */
function mappedHole(number: number, tee: { x: number; y: number }, pin: { x: number; y: number }): HoleModel {
  const mid = { x: (tee.x + pin.x) / 2, y: (tee.y + pin.y) / 2 };
  return { number, par: 4, centreline: [tee, pin], tees: [square20(tee.x, tee.y, 4)], fairways: [square20(mid.x, mid.y, 40)], greens: [square20(pin.x, pin.y, 12)], bunkers: [], water: [] };
}

describe("routedHoles", () => {
  it("lays an invented course out with no hole on another", () => {
    for (const seed of SEEDS) {
      const course = proceduralCourse("Test", 18, seed);
      for (const rows of [1, 2, 3]) {
        const holes = routedHoles(course.holes, rows);
        expect(holes.map((hole) => hole.number)).toEqual(course.holes.map((hole) => hole.number));
        const fairways = holes.map((hole) => [...hole.fairways, ...hole.greens, ...hole.tees]);
        for (let a = 0; a < fairways.length; a += 1) {
          for (let b = a + 1; b < fairways.length; b += 1) expect(polygonArea(clipPolygons(fairways[a]!, fairways[b]!, "intersection")), `seed ${seed}, ${rows} rows, holes ${a + 1} and ${b + 1}`).toBe(0);
        }
      }
    }
  });

  it("starts each hole beside the green before it", () => {
    const holes = routedHoles(proceduralCourse("Test", 9, 3).holes, 1);
    for (let index = 1; index < holes.length; index += 1) {
      expect(holes[index]!.centreline[0]!.y).toBeCloseTo(holes[index - 1]!.centreline.at(-1)!.y);
    }
  });
});

describe("composeCourseLid", () => {
  it.each([[18, wide], [9, square], [9, wide], [18, square]] as const)("draws every hole of an invented course of %i inside the lid", (count, area) => {
    for (const seed of SEEDS) {
      const course = proceduralCourse("Test", count, seed);
      const lid = composeCourseLid(course, area);
      expect(lid.engravings.map((engraving) => engraving.id)).toEqual(expect.arrayContaining(["fairways", "greens"]));
      // Nothing is left to colour: the lid is engraving and nothing else.
      expect(lid.paints).toEqual([]);
      for (const hole of course.holes) {
        expect(lid.engravings.some((engraving) => engraving.id === `number-${hole.number}` && engraving.paths.length > 0), `seed ${seed}: number ${hole.number}`).toBe(true);
        expect(lid.engravings.some((engraving) => engraving.id === `tee-${hole.number}`)).toBe(true);
      }
      // All of it is inside the area: nothing is lost to the trim.
      const drawn = polygonBounds([...lid.engravings.filter((engraving) => !engraving.id.startsWith("water")).flatMap((engraving) => engraving.paths.map((path) => ({ outer: path, holes: [] })))]);
      expect(drawn.minX, `seed ${seed}`).toBeGreaterThanOrEqual(-area.widthMm / 2);
      expect(drawn.maxX, `seed ${seed}`).toBeLessThanOrEqual(area.widthMm / 2);
      expect(drawn.minY, `seed ${seed}`).toBeGreaterThanOrEqual(-area.heightMm / 2);
      expect(drawn.maxY, `seed ${seed}`).toBeLessThanOrEqual(area.heightMm / 2);
      // And it uses the lid: the course is not a stamp in the middle of it.
      expect(Math.max((drawn.maxX - drawn.minX) / area.widthMm, (drawn.maxY - drawn.minY) / area.heightMm), `seed ${seed}`).toBeGreaterThan(0.8);
    }
  });

  it("keeps the shapes apart, and rules the water inside its outline", () => {
    let ponds = 0;
    for (const seed of SEEDS) {
      const lid = composeCourseLid(proceduralCourse("Test", 18, seed), wide);
      for (let a = 0; a < AREAS.length; a += 1) {
        for (let b = a + 1; b < AREAS.length; b += 1) {
          expect(polygonArea(clipPolygons(shapesOf(lid, AREAS[a]!), shapesOf(lid, AREAS[b]!), "intersection")), `seed ${seed}: ${AREAS[a]} and ${AREAS[b]}`).toBe(0);
        }
      }
      const water = shapesOf(lid, "water");
      const waves = lid.engravings.find((engraving) => engraving.id === "water-waves")?.paths ?? [];
      if (!water.length) continue;
      ponds += 1;
      expect(waves.length, `seed ${seed}`).toBeGreaterThan(0);
      const pond = polygonBounds(water);
      const ruled = polygonBounds(waves.map((path) => ({ outer: path, holes: [] })));
      expect(ruled.minX).toBeGreaterThan(pond.minX);
      expect(ruled.maxX).toBeLessThan(pond.maxX);
    }
    expect(ponds).toBeGreaterThan(0);
  });

  it("draws a mapped course where it lies, north at the top", () => {
    // Two holes side by side, the second to the east and played south.
    const course: CourseModel = { name: "Mapped", holes: [mappedHole(1, { x: 0, y: 0 }, { x: 0, y: 300 }), mappedHole(2, { x: 200, y: 300 }, { x: 200, y: 0 })] };
    const lid = composeCourseLid(course, square);
    const centre = (id: string) => {
      const bounds = polygonBounds(lid.engravings.find((engraving) => engraving.id === id)!.paths.map((path) => ({ outer: path, holes: [] })));
      return { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
    };
    // East is right, and north is up, which in lid space is toward smaller y.
    expect(centre("tee-2").x).toBeGreaterThan(centre("tee-1").x);
    expect(centre("tee-2").y).toBeLessThan(centre("tee-1").y);
  });

  it("turns a mapped course a quarter only when that fits much better", () => {
    const long: CourseModel = { name: "Links", holes: [mappedHole(1, { x: 0, y: 0 }, { x: 0, y: 400 }), mappedHole(2, { x: 0, y: 450 }, { x: 0, y: 850 }), mappedHole(3, { x: 0, y: 900 }, { x: 0, y: 1300 })] };
    const span = (area: LidContext) => {
      const bounds = polygonBounds(shapesOf(composeCourseLid(long, area), "fairways"));
      return { width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY };
    };
    // On a wide lid a course that runs north to south is laid on its side.
    expect(span(wide).width).toBeGreaterThan(span(wide).height);
    expect(span({ widthMm: 80, heightMm: 190 }).height).toBeGreaterThan(span({ widthMm: 80, heightMm: 190 }).width);
  });

  /** Eighteen holes in a block about as wide as it is long: six rows of three, each played north. */
  const blockCourse = (yards: boolean): CourseModel => ({
    name: "Block",
    holes: Array.from({ length: 18 }, (_, index) => {
      const tee = { x: (index % 6) * 180, y: Math.floor(index / 6) * 380 };
      return { ...mappedHole(index + 1, tee, { x: tee.x, y: tee.y + 300 }), ...(yards ? { yards: 300 + index } : {}) };
    }),
  });
  const boundsOf = (lid: LidArtwork, test: (id: string) => boolean) => polygonBounds(lid.engravings.filter((engraving) => test(engraving.id)).flatMap((engraving) => engraving.paths.map((path) => ({ outer: path, holes: [] }))));

  it("puts the scorecard in the ends of a lid the course does not fill", () => {
    const lid = composeCourseLid(blockCourse(true), wide, { showYardage: true });
    // Two blocks: a heading, nine holes and a total in each, and the two rules.
    for (const half of [1, 2]) {
      expect(lid.engravings.filter((engraving) => engraving.id.startsWith(`card-${half}-row-`))).toHaveLength(11);
      expect(lid.engravings.find((engraving) => engraving.id === `card-${half}-rules`)!.paths).toHaveLength(2);
    }
    const left = boundsOf(lid, (id) => id.startsWith("card-1-"));
    const right = boundsOf(lid, (id) => id.startsWith("card-2-"));
    const map = boundsOf(lid, (id) => !id.startsWith("card-"));
    // Out at the left, in at the right, the course between them, and all of it on the lid.
    expect(left.minX).toBeGreaterThanOrEqual(-wide.widthMm / 2);
    expect(left.maxX).toBeLessThan(map.minX);
    expect(map.maxX).toBeLessThan(right.minX);
    expect(right.maxX).toBeLessThanOrEqual(wide.widthMm / 2);
    for (const block of [left, right]) {
      expect(block.minY).toBeGreaterThanOrEqual(-wide.heightMm / 2);
      expect(block.maxY).toBeLessThanOrEqual(wide.heightMm / 2);
    }
    // Yards are a third column, there only when asked for and known for every hole.
    const width = (artwork: LidArtwork) => {
      const bounds = boundsOf(artwork, (id) => id.startsWith("card-1-"));
      return bounds.maxX - bounds.minX;
    };
    expect(width(lid)).toBeGreaterThan(width(composeCourseLid(blockCourse(true), wide)) + 3);
    expect(width(composeCourseLid(blockCourse(false), wide, { showYardage: true }))).toBeCloseTo(width(composeCourseLid(blockCourse(true), wide)));
  });

  it("leaves the scorecard off where the course fills the lid", () => {
    for (const seed of SEEDS) expect(composeCourseLid(proceduralCourse("Test", 18, seed), wide, { showYardage: true }).engravings.some((engraving) => engraving.id.startsWith("card-")), `seed ${seed}`).toBe(false);
    // And a lid with no room at its ends has none either.
    expect(composeCourseLid(blockCourse(true), { widthMm: 80, heightMm: 190 }).engravings.some((engraving) => engraving.id.startsWith("card-"))).toBe(false);
  });

  it("gives a long hole with no fairway on the map a band along its line, and a par 3 none", () => {
    const bare = (number: number, par: 3 | 4, x: number): HoleModel => ({ ...mappedHole(number, { x, y: 0 }, { x, y: 300 }), par, fairways: [] });
    const lid = composeCourseLid({ name: "Bare", holes: [bare(1, 4, 0), bare(2, 3, 200)] }, square);
    const fairways = shapesOf(lid, "fairways");
    expect(fairways).toHaveLength(1);
    // It lies on the first hole's line, between tee and green, and keeps off the green.
    const band = polygonBounds(fairways);
    const tee = boundsOf(lid, (id) => id === "tee-1");
    const green = polygonBounds(shapesOf(lid, "greens"));
    expect(band.minX).toBeLessThan(tee.minX);
    expect(band.maxX).toBeGreaterThan(tee.maxX);
    expect(band.maxY).toBeLessThan(tee.minY);
    expect(polygonArea(clipPolygons(fairways, shapesOf(lid, "greens"), "intersection"))).toBe(0);
    expect(band.minY).toBeGreaterThan(green.minY);
    // The line of play runs from the tee to the band, as to a mapped fairway.
    expect(lid.engravings.some((engraving) => engraving.id === "play-1")).toBe(true);
  });

  it("has nothing to draw for a course with no holes", () => {
    expect(composeCourseLid({ name: "Empty", holes: [] }, wide)).toMatchObject({ paints: [], engravings: [] });
  });

  it("is what the module puts on the box, all of it plain wood", () => {
    const course = proceduralCourse("Pine Hollow", 18, 1225);
    const layout = boxLayout({ count: 18, widthMm: 96, heightMm: 99, eachMm: 9 }, 3);
    const artwork = golfModule.lid!(course, { courseId: "", courseName: "Pine Hollow", holeCount: "18", seed: 1225, showYardage: true, trees: true }, layout.art);
    const box = planBox(layout, 3, { title: "Pine Hollow", artwork });
    const [lid, rim] = box.lid;
    expect(lid!.material).toBe("frame");
    expect(rim!.material).toBe("frame");
    expect(new Set(box.pieces.map((piece) => piece.material))).toEqual(new Set(["frame"]));
    expect(lid!.paints).toEqual([]);
    expect(lid!.scores.length).toBeGreaterThan(18);
    expect(lid!.fills.length).toBeGreaterThanOrEqual(36);
    expect(box.warnings).toEqual([]);
  });
});
