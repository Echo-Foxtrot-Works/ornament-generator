import { describe, expect, it } from "vitest";
import { buildFrame, clipPolygons, createModuleRegistry, DEFAULT_FRAME, defaultParams, frameContext, FRAME_SHAPES, ornamentSvg, planOrnament, polygonArea, polygonBounds, type DataIO } from "@ornaments/core";
import { fitHole, golfModule, MINIMUM_RADIUS_MM, OSM_ATTRIBUTION, proceduralCourse } from "./index.ts";

const io: DataIO = { fetchJson: () => Promise.reject(new Error("Procedural courses make no requests.")) };
const defaults = defaultParams(golfModule.params);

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
    const frame = frameContext(buildFrame(DEFAULT_FRAME));
    const item = { id: "hole-3", label: "Hole 3" };
    const hole = course.holes[2]!;

    const full = golfModule.compose(course, item, values, frame);
    expect(full.texts.map((text) => text.text)).toEqual(["Pine Hills", `Hole 3 · Par ${hole.par} · ${hole.yards} yds`]);
    expect(full.engravings.some((engraving) => engraving.id === "trees" && engraving.paths.length > 10)).toBe(true);

    const bare = golfModule.compose(course, item, { ...values, showYardage: false, trees: false }, frame);
    expect(bare.texts[1]?.text).toBe(`Hole 3 · Par ${hole.par}`);
    expect(bare.engravings.some((engraving) => engraving.id === "trees")).toBe(false);
  });

  // The promise the composition makes to core, checked across many drawn holes:
  // whatever the hole looks like, the frame plate comes out as one piece and
  // the green has something under it.
  it.each(FRAME_SHAPES)("builds every hole of several courses on a %s without losing a part", (shape) => {
    const config = { ...DEFAULT_FRAME, shape };
    const frame = buildFrame(config);
    for (const seed of [1, 7, 42, 1225, 9999]) {
      const course = proceduralCourse("Test", 18, seed);
      for (const hole of course.holes) {
        const where = `seed ${seed} hole ${hole.number}`;
        const plan = planOrnament(golfModule.compose(course, { id: `hole-${hole.number}`, label: "" }, defaults, frameContext(frame)), config);
        expect(plan.warnings.filter((warning) => warning.code !== "empty-region"), where).toEqual([]);
        const plate = plan.pieces.find((piece) => piece.id === "frame")!;
        expect(plate.polygons, where).toHaveLength(1);
        expect(plate.texts, where).toHaveLength(2);
        const green = plan.pieces.find((piece) => piece.id === "green");
        expect(green, where).toBeDefined();
        expect(polygonArea(clipPolygons(green!.polygons, frame.body, "intersection")), where).toBeCloseTo(polygonArea(green!.polygons), 3);
        // Nothing loose pokes outside the body.
        const body = polygonBounds(frame.body);
        for (const piece of plan.pieces.filter((candidate) => candidate.kind === "loose")) {
          const extent = polygonBounds(piece.polygons);
          expect(extent.minX >= body.minX && extent.maxX <= body.maxX && extent.minY >= body.minY && extent.maxY <= body.maxY, `${where} ${piece.id}`).toBe(true);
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

    await expect(golfModule.resolve({ ...defaults, courseId: "../../etc/passwd" }, api)).rejects.toThrow(/not a course/);
    expect(asked).toHaveLength(2);
  });

  it("exports a hole as a cut sheet", async () => {
    const course = await golfModule.resolve(defaults, io);
    const plan = planOrnament(golfModule.compose(course, { id: "hole-1", label: "Hole 1" }, defaults, frameContext(buildFrame(DEFAULT_FRAME))), DEFAULT_FRAME);
    const svg = ornamentSvg(plan, { kerfMm: DEFAULT_FRAME.kerfMm });
    expect(svg).toContain(`id="green"`);
    expect(svg).not.toContain("<text");
    expect(plan.pieces.find((piece) => piece.id === "frame")!.texts.map((text) => text.text)).toEqual(["Pine Hollow", expect.stringMatching(/^Hole 1 · Par \d · \d+ yds$/)]);
    expect(svg).not.toMatch(/NaN|undefined/);
  });
});
