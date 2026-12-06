import { describe, expect, it } from "vitest";
import { buildFrame, circle, clipPolygons, createModuleRegistry, DEFAULT_FRAME, defaultParams, frameContext, CLASSIC_SHAPES, MIN_FEATURE_MM, offsetPolygons, ornamentSvg, planOrnament, pointInPolygons, polygonArea, rectangle, ringCentroid, solid, unionPolygons, type DataIO, type FrameContext, type Polygon } from "@ornaments/core";
import { composeHole, placeHole } from "./compose/hole.ts";
import { fitHole, golfModule, MINIMUM_RADIUS_MM, OSM_ATTRIBUTION, proceduralCourse, proceduralHole, type ComposeOptions, type CourseModel, type HoleModel } from "./index.ts";
import { createRng } from "./rng.ts";

const io: DataIO = { fetchJson: () => Promise.reject(new Error("Procedural courses make no requests.")) };
const defaults = defaultParams(golfModule.params);

/** The built-up composition, which the module no longer uses: it builds the hole up under a plaque, and that is tested in compose/layered.test.ts. */
const builtUp = (course: CourseModel, number: number, frame: FrameContext, options: Partial<ComposeOptions> = {}) =>
  composeHole(course.holes.find((hole) => hole.number === number)!, { title: course.name, showYardage: true, trees: true, ...options }, frame);

describe("procedural course", () => {
  it("draws the same course from the same seed, and another from another", () => {
    expect(proceduralCourse("A", 18, 7)).toEqual(proceduralCourse("A", 18, 7));
    expect(proceduralCourse("A", 18, 7).holes[0]).not.toEqual(proceduralCourse("A", 18, 8).holes[0]);
  });

  it("lays out par-36 nines with believable yardages", () => {
    const course = proceduralCourse("A", 18, 42);
    expect(course.holes.map((hole) => hole.number)).toEqual(Array.from({ length: 18 }, (_, index) => index + 1));
    expect(course.holes.slice(0, 9).reduce((sum, hole) => sum + hole.par, 0)).toBe(36);
    expect(course.holes.slice(9).reduce((sum, hole) => sum + hole.par, 0)).toBe(36);
    for (const hole of course.holes) {
      const [shortest, longest] = { 3: [130, 215], 4: [325, 450], 5: [490, 580] }[hole.par];
      expect(hole.yards).toBeGreaterThanOrEqual(shortest!);
      expect(hole.yards).toBeLessThanOrEqual(longest!);
      expect(hole.greens).toHaveLength(1);
      expect(hole.fairways).toHaveLength(hole.par === 3 ? 0 : 1);
      expect(hole.bunkers.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("keeps a par 3's pond beside the line of play, never across it", () => {
    let ponds = 0;
    for (let seed = 1; seed <= 800; seed += 1) {
      const hole = proceduralHole(1, 3, createRng(seed));
      for (const pond of hole.water) {
        ponds += 1;
        const nearest = Math.min(...hole.centreline.flatMap((point) => pond.outer.map((corner) => Math.hypot(corner.x - point.x, corner.y - point.y))));
        expect(hole.centreline.some((point) => pointInPolygons(point, [pond])), `seed ${seed}`).toBe(false);
        expect(nearest, `seed ${seed}`).toBeGreaterThan(3);
      }
    }
    // About two par 3s in five have a pond; without that the loop above proves nothing.
    expect(ponds).toBeGreaterThan(200);
  });
});

describe("fitHole", () => {
  const box = { minX: -25, maxX: 25, minY: -35, maxY: 15 };

  it("stands the hole upright with the green at the top, whatever its bearing", () => {
    const hole = proceduralCourse("A", 9, 3).holes[0]!;
    // The same hole laid out heading east instead of north.
    const turned = (point: { x: number; y: number }) => ({ x: point.y, y: -point.x });
    const eastward = { ...hole, centreline: hole.centreline.map(turned), tees: [], fairways: [], bunkers: [], water: [], greens: hole.greens.map((green) => ({ outer: green.outer.map(turned), holes: [] })) };
    for (const candidate of [hole, eastward]) {
      const fitted = fitHole(candidate, box);
      const tee = fitted.centreline[0]!;
      const pin = fitted.centreline.at(-1)!;
      expect(pin.x).toBeCloseTo(tee.x, 6);
      expect(pin.y).toBeLessThan(tee.y);
    }
  });

  it("keeps a dogleg on the side it was drawn", () => {
    // North-up course space: this hole bends to the east, which is the right of the line of play.
    const hole = { number: 1, par: 4 as const, centreline: [{ x: 0, y: 0 }, { x: 60, y: 150 }, { x: 0, y: 300 }], tees: [], fairways: [], greens: [], bunkers: [], water: [] };
    const fitted = fitHole(hole, box);
    expect(fitted.centreline[1]!.x).toBeGreaterThan(fitted.centreline[0]!.x);
  });

  it("enlarges a green that would be too small to cut", () => {
    const longest = proceduralCourse("A", 18, 42).holes.find((hole) => hole.par === 5)!;
    const [green] = fitHole(longest, box).greens;
    expect(Math.sqrt(polygonArea([green!]) / Math.PI)).toBeGreaterThanOrEqual(MINIMUM_RADIUS_MM.green - 0.01);
  });

  // Course space, metres, north up.
  const square = (x: number, y: number, half: number): Polygon => solid(rectangle(x - half, y - half, x + half, y + half));
  const model = (centreline: { x: number; y: number }[], parts: Partial<HoleModel>): HoleModel => ({ number: 1, par: 3, centreline, tees: [], fairways: [], greens: [], bunkers: [], water: [], ...parts });
  const centre = (polygon: Polygon) => ringCentroid(polygon.outer);
  const radius = (polygon: Polygon) => Math.sqrt(polygonArea([polygon]) / Math.PI);

  it("takes the scale from the hole, not from a lake beside it", () => {
    // A 97 m par 3 along a reservoir 600 m long.
    const hole = model([{ x: 0, y: 0 }, { x: 0, y: 97 }], { tees: [square(0, -3, 4)], greens: [square(0, 97, 8)], water: [solid(rectangle(20, -250, 140, 350))] });
    const fitted = fitHole(hole, box);
    const tee = centre(fitted.tees[0]!);
    const green = centre(fitted.greens[0]!);
    expect(tee.y - green.y).toBeGreaterThan(20);
    expect(pointInPolygons(tee, fitted.greens)).toBe(false);
    // With no hazard at all the hole fills the box.
    const bare = fitHole({ ...hole, water: [] }, box);
    expect(centre(bare.tees[0]!).y - centre(bare.greens[0]!).y).toBeGreaterThan(40);
  });

  it("still counts a greenside bunker towards the extent, so it stays in view", () => {
    const hole = model([{ x: 0, y: 0 }, { x: 0, y: 150 }], { tees: [square(0, -3, 4)], greens: [square(0, 150, 8)], bunkers: [square(0, 172, 6)] });
    const [bunker] = fitHole(hole, box).bunkers;
    // Enlarging it to a size that can be cut may carry its edge a little past the box, no more.
    expect(Math.min(...bunker!.outer.map((point) => point.y))).toBeGreaterThan(box.minY - 1);
  });

  it("draws a hole whose line has no length at a fixed size, north up", () => {
    // Two points that are the same but for rounding: no bearing to turn by, no length to scale by.
    for (const pin of [{ x: 5, y: 5 }, { x: 5 + 1e-9, y: 5 }, { x: 5, y: 5 - 1e-9 }]) {
      const fitted = fitHole(model([{ x: 5, y: 5 }, pin], { tees: [square(5, -15, 3)], greens: [solid(circle({ x: 5, y: 5 }, 10, 32))] }), box);
      const tee = centre(fitted.tees[0]!);
      const green = centre(fitted.greens[0]!);
      expect(tee.x).toBeCloseTo(green.x, 3);
      expect(tee.y).toBeGreaterThan(green.y + 10);
    }
    // A green alone is drawn at the scale of a short pitch, not blown up to fill the box.
    const alone = fitHole(model([{ x: 5, y: 5 }, { x: 5, y: 5 }], { greens: [solid(circle({ x: 5, y: 5 }, 10, 32))] }), box);
    expect(radius(alone.greens[0]!)).toBeGreaterThan(MINIMUM_RADIUS_MM.green);
    expect(radius(alone.greens[0]!)).toBeLessThan(10);
    // And nothing at all but the line stays finite.
    const line = fitHole(model([{ x: 5, y: 5 }, { x: 5, y: 5 }], { bunkers: [square(6, 5, 0.5)] }), box);
    expect([...line.centreline, ...line.bunkers[0]!.outer].every((point) => Math.abs(point.x) < 100 && Math.abs(point.y) < 100)).toBe(true);
  });

  it("pushes hazards clear of the green the hole is played to, wherever it comes in the list", () => {
    // A second green 40 m beyond, listed first; the bunker sits right on the real one.
    const hole = model([{ x: 0, y: 0 }, { x: 0, y: 400 }], { par: 4, greens: [square(0, 440, 7), square(0, 400, 8)], bunkers: [square(0, 400, 3)] });
    const fitted = fitHole(hole, box);
    const played = fitted.greens[1]!;
    const [bunker] = fitted.bunkers;
    const apart = Math.hypot(centre(bunker!).x - centre(played).x, centre(bunker!).y - centre(played).y);
    expect(apart).toBeGreaterThanOrEqual(radius(played) * 0.9 + radius(bunker!) - 0.01);
  });

  it("returns nothing for a hole with no geometry", () => {
    expect(fitHole({ number: 1, par: 4, centreline: [], tees: [], fairways: [], greens: [], bunkers: [], water: [] }, box).greens).toEqual([]);
  });
});

describe("golf module", () => {
  it("registers and offers one ornament per hole", async () => {
    expect(createModuleRegistry([golfModule]).require("golf").name).toBe("Golf course holes");
    const course = await golfModule.resolve({ ...defaults, holeCount: "9" }, io);
    expect(golfModule.items(course)).toHaveLength(9);
    expect(golfModule.items(course)[0]).toEqual({ id: "hole-1", label: "Hole 1", message: { text: "Hole {number}", values: { number: 1 } } });
    expect(() => golfModule.compose(course, { id: "hole-19", label: "Hole 19" }, defaults, frameContext(buildFrame(DEFAULT_FRAME)))).toThrow(/no hole-19/);
  });

  it("captions each hole and honours the yardage and tree settings", async () => {
    const values = { ...defaults, courseName: "Pine Hills" };
    const course = await golfModule.resolve(values, io);
    const frame = frameContext(buildFrame({ ...DEFAULT_FRAME, shape: "arch" }));
    const item = { id: "hole-3", label: "Hole 3" };
    const hole = course.holes[2]!;

    const full = golfModule.compose(course, item, values, frame);
    expect(full.texts.map((text) => text.text)).toEqual([`Pine Hills · Par ${hole.par} · ${hole.yards} yds`]);
    expect(full.regions.some((region) => region.id === "plaque" && region.overhang)).toBe(true);
    expect(full.engravings.some((engraving) => engraving.id === "trees" && engraving.paths.length > 10)).toBe(true);

    const bare = golfModule.compose(course, item, { ...values, showYardage: false, trees: false }, frame);
    expect(bare.texts.at(-1)?.text).toBe(`Pine Hills · Par ${hole.par}`);
    expect(bare.engravings.some((engraving) => engraving.id === "trees")).toBe(false);
  });

  // The promise the composition makes to core, checked across many drawn holes:
  // whatever the hole looks like, the frame plate comes out as one piece, the
  // tee and the green are there whole, and no hazard goes missing unseen.
  it.each(CLASSIC_SHAPES)("builds every hole of several courses on a %s without losing a part", (shape) => {
    const config = { ...DEFAULT_FRAME, shape };
    const frame = buildFrame(config);
    const context = frameContext(frame);
    // What the cut keeps of a shape: the planner's own rule.
    const cuttable = (polygons: Polygon[]) => offsetPolygons(offsetPolygons(polygons, -MIN_FEATURE_MM / 2), MIN_FEATURE_MM / 2);
    for (const seed of [1, 7, 42, 1225, 9999]) {
      const course = proceduralCourse("Test", 18, seed);
      for (const hole of course.holes) {
        const where = `seed ${seed} hole ${hole.number}`;
        const design = builtUp(course, hole.number, context);
        const plan = planOrnament(design, config);
        const pieces = (id: string) => plan.pieces.filter((piece) => piece.id === id || piece.id.startsWith(`${id}-`));

        // The planner may say it left a hazard out, and nothing else. Whether it was right to is checked below.
        expect(plan.warnings.filter((warning) => !(warning.code === "empty-region" && (warning.regionId === "water" || warning.regionId === "bunker"))), where).toEqual([]);
        const plate = plan.pieces.find((piece) => piece.id === "frame")!;
        expect(plate.polygons, where).toHaveLength(1);
        expect(plate.texts, where).toHaveLength(2);

        // The tee and the green are never left out, and never trimmed by the edge. The planner clips to the
        // body before anyone can look, so this is asked of the design: what the module drew lies inside already.
        for (const id of ["tee", "green"]) {
          const drawn = design.regions.find((region) => region.id === id)?.polygons ?? [];
          expect(pieces(id), `${where} ${id}`).toHaveLength(1);
          expect(polygonArea(clipPolygons(drawn, id === "green" ? frame.window : frame.body, "difference")), `${where} ${id}`).toBeLessThan(1e-3);
        }

        // A hazard may be left out only when nothing of it would show: all of it lies under the frame
        // plate, which there is the protected spine and the green's surround. Where a piece of it could
        // be cut and seen, it must be among the pieces.
        const fitted = placeHole(hole, context);
        const frameLevel = unionPolygons(...plan.pieces.filter((piece) => piece.layer === "frame").map((piece) => piece.polygons));
        for (const [id, drawn] of [["water", fitted.water], ["bunker", fitted.bunkers]] as const) {
          const shown = unionPolygons(...pieces(id).map((piece) => piece.polygons));
          for (const hazard of drawn) {
            if (polygonArea(clipPolygons([hazard], shown, "intersection")) > 0) continue;
            expect(cuttable(clipPolygons([hazard], frameLevel, "difference")), `${where}: a ${id} was left out`).toEqual([]);
          }
        }
      }
    }
  });

  it("names which parameters need the course fetched again", () => {
    expect(golfModule.resolveKeys).toEqual(["courseId", "holeCount", "seed"]);
  });

  it("searches and loads a real course through the data API, and credits the source", async () => {
    const asked: string[] = [];
    const hole = (ref: string, east: number) => ({ type: "way", tags: { golf: "hole", ref, par: "4" }, geometry: [{ lat: 45, lon: -93 + east }, { lat: 45.003, lon: -93 + east }] });
    const api: DataIO = {
      fetchJson: (path) => {
        asked.push(path);
        if (path.startsWith("/v1/courses/search")) return Promise.resolve({ results: [{ id: "way/42", name: "Fixture Links", detail: "Minnesota" }, { id: "node/1", name: "Not a course area" }, { name: "No id" }, "junk"] });
        return Promise.resolve({ elements: [hole("1", 0), hole("2", 0.002)] });
      },
    };
    const field = golfModule.params.courseId;
    if (field.kind !== "lookup") throw new Error("courseId should be a lookup field.");
    expect(await field.search(" fixture & links ", api)).toEqual([{ value: "way/42", label: "Fixture Links", detail: "Minnesota" }]);
    expect(asked[0]).toBe("/v1/courses/search?q=fixture%20%26%20links");

    const course = await golfModule.resolve({ ...defaults, courseId: "way/42", courseName: "Fixture Links" }, api);
    expect(asked[1]).toBe("/v1/courses/way/42");
    expect(golfModule.items(course).map((item) => item.label)).toEqual(["Hole 1", "Hole 2"]);
    expect(golfModule.attribution?.(course)).toBe(OSM_ATTRIBUTION);
    expect(golfModule.attribution?.(await golfModule.resolve(defaults, io))).toBeUndefined();

    // A course mapped without an outline is known by one of its holes.
    await golfModule.resolve({ ...defaults, courseId: "hole/511", courseName: "Flying Horse North" }, api);
    expect(asked[2]).toBe("/v1/courses/hole/511");
    asked.pop();

    await expect(golfModule.resolve({ ...defaults, courseId: "../../etc/passwd" }, api)).rejects.toThrow(/not a course/);
    expect(asked).toHaveLength(2);
  });

  it("exports a hole as a cut sheet", async () => {
    const course = await golfModule.resolve(defaults, io);
    const plan = planOrnament(golfModule.compose(course, { id: "hole-1", label: "Hole 1" }, defaults, frameContext(buildFrame(DEFAULT_FRAME))), DEFAULT_FRAME);
    const svg = ornamentSvg(plan, { kerfMm: DEFAULT_FRAME.kerfMm });
    expect(svg).toContain(`id="hole"`);
    expect(svg).not.toContain(`id="green"`);
    expect(svg).toContain(`id="plaque"`);
    expect(svg).not.toContain("<text");
    expect(plan.pieces.filter((piece) => piece.kind === "plate").map((piece) => piece.id)).toEqual(["back", "frame"]);
    // "Hole 1" is left bare on an engraved plaque; the details are engraved along the rim.
    expect(plan.pieces.find((piece) => piece.id === "plaque")!.fills.length).toBeGreaterThan(0);
    expect(plan.pieces.find((piece) => piece.id === "frame")!.fills.length).toBeGreaterThan(10);
    expect(svg).not.toMatch(/NaN|undefined/);
  });
});
