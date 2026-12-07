import { describe, expect, it } from "vitest";
import { buildFrame, DEFAULT_FRAME, frameContext, planOrnament, polygonArea, polygonBounds } from "@ornaments/core";
import { composeHole } from "../compose/hole.ts";
import { NUMBERS_INFERRED_MESSAGE, OSM_ATTRIBUTION, parseOsmCourse } from "./osm.ts";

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

  it("gives the same course whatever order the elements arrive in", () => {
    const shuffled = [...response.elements.slice(7), ...response.elements.slice(0, 7)].reverse();
    expect(parseOsmCourse({ elements: shuffled }, "Fallback")).toEqual(course);
  });

  it("produces holes the composition can build", () => {
    const config = { ...DEFAULT_FRAME, shape: "bauble" as const };
    const frame = buildFrame(config);
    for (const candidate of course.holes) {
      const plan = planOrnament(composeHole(candidate, { title: course.name, showYardage: true, trees: true }, frameContext(frame)), config);
      expect(plan.warnings.filter((warning) => warning.code !== "empty-region"), `hole ${candidate.number}`).toEqual([]);
      expect(plan.pieces.find((piece) => piece.id === "frame")!.polygons).toHaveLength(1);
      expect(plan.pieces.some((piece) => piece.id === "green")).toBe(true);
    }
  });
});

// Each of these is a way real courses are mapped that the parser once got wrong.
describe("parseOsmCourse on awkward mapping", () => {
  const rect = (west: number, south: number, east: number, north: number) => [at(west, south), at(east, south), at(east, north), at(west, north), at(west, south)];
  const parse = (...elements: unknown[]) => parseOsmCourse({ elements }, "Test");
  const only = (...elements: unknown[]) => parse(...elements).holes[0]!;

  it("turns round a hole line drawn from green to tee", () => {
    const backwards = only(way({ golf: "hole", ref: "1" }, [at(0, 300), at(0, 0)]), way({ golf: "tee" }, box(0, -4, 5)), way({ golf: "green" }, box(0, 302, 12)));
    expect(backwards.centreline.at(-1)!.y - backwards.centreline[0]!.y).toBeCloseTo(300, 0);
    expect(backwards.tees).toHaveLength(1);
    expect(polygonArea(backwards.greens)).toBeCloseTo(24 * 24, 0);
    // Either clue alone is enough.
    expect(only(way({ golf: "hole" }, [at(0, 300), at(0, 0)]), way({ golf: "tee" }, box(0, -4, 5))).tees).toHaveLength(1);
    expect(polygonArea(only(way({ golf: "hole" }, [at(0, 300), at(0, 0)]), way({ golf: "green" }, box(0, 302, 12))).greens)).toBeCloseTo(24 * 24, 0);
  });

  it("leaves a hole alone when the next hole's tee stands by its green", () => {
    const course = parse(
      way({ golf: "hole", ref: "1" }, [at(0, 0), at(0, 300)]),
      way({ golf: "hole", ref: "2" }, [at(30, 320), at(330, 320)]),
      way({ golf: "tee" }, box(0, -4, 5)),
      way({ golf: "green" }, box(0, 302, 12)),
      way({ golf: "tee" }, box(26, 320, 5)),
      way({ golf: "green" }, box(332, 320, 12)),
    );
    const [first, second] = course.holes;
    expect(first!.centreline.at(-1)!.y).toBeGreaterThan(first!.centreline[0]!.y);
    expect(second!.centreline.at(-1)!.x).toBeGreaterThan(second!.centreline[0]!.x);
    expect(course.holes.map((candidate) => [candidate.tees.length, Math.round(polygonArea(candidate.greens))])).toEqual([[1, 576], [1, 576]]);
  });

  // Three loops of nine fanning out from one clubhouse, each tagged 1 to 9: hole n+1 tees off beside hole n's green.
  const loop = (east: number) => Array.from({ length: 9 }, (_, index) => way({ golf: "hole", ref: String(index + 1), par: "4" }, [at(east, index * 400), at(east, index * 400 + 350)]));
  /** A fixed shuffle: every third element, three times over. */
  const dealt = <T>(items: T[]) => [0, 1, 2].flatMap((start) => items.filter((_, index) => index % 3 === start)).reverse();

  it("numbers a club's loops 1 to 9, 10 to 18 and 19 to 27, west to east, in any element order", () => {
    const west = loop(-1000);
    const middle = loop(0);
    const east = loop(1000);
    const listings = [[...west, ...middle, ...east], [...east, ...middle, ...west], dealt([...middle, ...west, ...east])];
    const courses = listings.map((elements) => parse(...elements));
    for (const course of courses) {
      expect(course.holes.map((candidate) => candidate.number)).toEqual(Array.from({ length: 27 }, (_, index) => index + 1));
      // Each loop is one column of holes, played south to north.
      expect(course.holes.map((candidate) => Math.round(candidate.centreline[0]!.x / 1000))).toEqual([...Array<number>(9).fill(-1), ...Array<number>(9).fill(0), ...Array<number>(9).fill(1)]);
      for (const nine of [0, 9, 18]) {
        const starts = course.holes.slice(nine, nine + 9).map((candidate) => candidate.centreline[0]!.y);
        expect(starts).toEqual([...starts].sort((a, b) => a - b));
      }
      expect(course.notice).toBeUndefined();
    }
    expect(courses[1]).toEqual(courses[0]);
    expect(courses[2]).toEqual(courses[0]);
  });

  it("follows a loop from green to next tee rather than by which hole lies west", () => {
    // Two loops whose first holes cross: one starts in the west and plays its second hole in the east, the other the reverse.
    const hole = (ref: string, from: [number, number], to: [number, number]) => way({ golf: "hole", ref }, [at(...from), at(...to)]);
    const course = parse(hole("2", [20, 340], [20, 640]), hole("1", [0, 0], [480, 300]), hole("2", [480, 340], [480, 640]), hole("1", [500, 0], [20, 300]));
    const startsAt = (number: number) => Math.round(course.holes.find((candidate) => candidate.number === number)!.centreline[0]!.x + 250);
    expect(course.holes.map((candidate) => candidate.number)).toEqual([1, 2, 3, 4]);
    expect([1, 2, 3, 4].map(startsAt)).toEqual([0, 480, 500, 20]);
  });

  it("numbers holes with no ref the same way in any element order", () => {
    const elements = [way({ golf: "hole" }, [at(500, 0), at(500, 300)]), way({ golf: "hole", ref: "1" }, [at(0, 0), at(0, 300)]), way({ golf: "hole" }, [at(-500, 0), at(-500, 300)]), way({ golf: "hole" }, [at(200, 0), at(200, 300)])];
    const forwards = parse(...elements);
    expect(parse(...[...elements].reverse())).toEqual(forwards);
    // The numbered hole keeps 1; the others follow from west to east.
    expect(forwards.holes.map((candidate) => Math.round(candidate.centreline[0]!.x + 50))).toEqual([0, -500, 200, 500]);
  });

  it("shows the first 36 holes of a bigger club, and says that it left some out", () => {
    const holes = Array.from({ length: 45 }, (_, index) => way({ golf: "hole", ref: String(index + 1) }, [at(index * 100, 0), at(index * 100, 300)]));
    const course = parse(...dealt(holes));
    expect(course.holes.map((candidate) => candidate.number)).toEqual(Array.from({ length: 36 }, (_, index) => index + 1));
    expect(course.notice).toBe("This club has 45 holes mapped; the first 36 are shown.");
    expect(parse(...holes)).toEqual(course);
    expect(parse(...holes.slice(0, 36)).notice).toBeUndefined();
  });

  it("leaves a nineteenth hole out of the round, and any hole past a whole nine", () => {
    const holes = Array.from({ length: 35 }, (_, index) => way({ golf: "hole", ref: String(index + 1), ...(index === 18 ? {} : { par: "4" }) }, [at(index * 100, 0), at(index * 100, 300)]));
    const numbers = (count: number) => parse(...dealt(holes.slice(0, count))).holes.map((candidate) => candidate.number);
    const upTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
    // A bye hole after the eighteenth is not a hole of the course.
    const nineteen = parse(...dealt(holes.slice(0, 19)));
    expect(nineteen.holes.map((candidate) => candidate.number)).toEqual(upTo(18));
    expect(nineteen.notice).toBe("This club has 19 holes mapped; the first 18 are shown.");
    expect(numbers(26)).toEqual(upTo(18));
    expect(numbers(27)).toEqual(upTo(27));
    expect(numbers(35)).toEqual(upTo(27));
    // A full round, and anything shorter, is kept whole: there are courses of twelve holes.
    expect(parse(...holes.slice(0, 18)).notice).toBeUndefined();
    expect(numbers(12)).toEqual(upTo(12));
    expect(parse(...holes.slice(0, 27)).notice).toBeUndefined();
  });

  it("keeps one green a hole: the one at the end of its line, not a practice green beyond it", () => {
    const hole = only(way({ golf: "green" }, box(0, 345, 12)), way({ golf: "hole" }, [at(0, 0), at(0, 300)]), way({ golf: "green" }, box(0, 300, 10)));
    expect(hole.greens).toHaveLength(1);
    expect(polygonArea(hole.greens)).toBeCloseTo(20 * 20, 0);
  });

  it("gives a double green to both holes that end on it", () => {
    const course = parse(way({ golf: "hole", ref: "1" }, [at(0, 0), at(0, 300)]), way({ golf: "hole", ref: "2" }, [at(60, 600), at(45, 312)]), way({ golf: "green" }, rect(-15, 290, 60, 320)));
    expect(course.holes.map((candidate) => Math.round(polygonArea(candidate.greens)))).toEqual([75 * 30, 75 * 30]);
  });

  it("does not hand a neighbour's green to a hole that has none mapped", () => {
    // Hole 2's green is 50 m from where hole 1 ends: within reach, but hole 2's, and hole 1 does not end on it.
    const course = parse(way({ golf: "hole", ref: "1" }, [at(0, 0), at(0, 300)]), way({ golf: "hole", ref: "2" }, [at(350, 300), at(62, 300)]), way({ golf: "green" }, box(60, 300, 10)));
    expect(course.holes.map((candidate) => Math.round(polygonArea(candidate.greens) / 10))).toEqual([Math.round((Math.PI * 100) / 10), 40]);
  });

  // A dogleg mapped as a straight line from tee to green, with its fairway swinging 140 m out to the east.
  const banana = [at(10, 60), at(90, 100), at(140, 170), at(90, 240), at(10, 280), at(20, 262), at(80, 228), at(120, 170), at(80, 112), at(20, 78), at(10, 60)];

  it("gives a dogleg its fairway by the fairway's outline, not its centre", () => {
    expect(only(way({ golf: "hole" }, [at(0, 0), at(0, 300)]), way({ golf: "fairway" }, banana)).fairways).toHaveLength(1);
    // The hole next door runs past the bend, nearer the fairway's centre than the hole it belongs to.
    const course = parse(way({ golf: "hole", ref: "1" }, [at(0, 0), at(0, 300)]), way({ golf: "hole", ref: "2" }, [at(160, 300), at(160, 0)]), way({ golf: "fairway" }, banana));
    expect(course.holes.map((candidate) => candidate.fairways.length)).toEqual([1, 0]);
  });

  it("gives a shared fairway to every hole that plays along it", () => {
    const course = parse(
      way({ golf: "hole", ref: "1" }, [at(0, 0), at(0, 300)]),
      way({ golf: "hole", ref: "2" }, [at(40, 300), at(40, 0)]),
      // A third hole 70 m off: within reach of the fairway, but it is not this hole's.
      way({ golf: "hole", ref: "3" }, [at(130, 0), at(130, 300)]),
      way({ golf: "fairway" }, rect(-20, 50, 60, 250)),
    );
    expect(course.holes.map((candidate) => candidate.fairways.length)).toEqual([1, 1, 0]);
    // Each takes the band along its own line, 30 m either side, not the whole 80 m field:
    // hole 1 at x = 0 gets x from -20 (the field's edge) to 30, hole 2 at x = 40 gets 10 to 60.
    const spans = course.holes.slice(0, 2).map((candidate) => polygonBounds(candidate.fairways)).map((bounds) => [Math.round(bounds.minX - course.holes[0]!.centreline[0]!.x), Math.round(bounds.maxX - course.holes[0]!.centreline[0]!.x)]);
    expect(spans).toEqual([[-20, 30], [10, 60]]);
  });

  it("leaves a fairway only one hole plays whole, however far it reaches", () => {
    const course = parse(way({ golf: "hole", ref: "1" }, [at(0, 0), at(0, 300)]), way({ golf: "fairway" }, rect(-60, 50, 60, 250)));
    expect(polygonArea(course.holes[0]!.fairways)).toBeCloseTo(120 * 200, -1);
  });

  it("projects a course that straddles the antimeridian as one course", () => {
    const lat = -17;
    const fiji = (east: number, north: number) => {
      const lon = 180 + east / (111_320 * Math.cos((lat * Math.PI) / 180));
      return { lat: lat + north / 110_540, lon: lon > 180 ? lon - 360 : lon };
    };
    const course = parse(way({ golf: "hole", ref: "1" }, [fiji(-100, 0), fiji(100, 0)]), way({ golf: "hole", ref: "2" }, [fiji(150, 50), fiji(150, 250)]), way({ golf: "green" }, [fiji(90, -10), fiji(110, -10), fiji(110, 10), fiji(90, 10), fiji(90, -10)]));
    const [first, second] = course.holes;
    expect(first!.yards).toBe(219);
    expect(first!.centreline[1]!.x - first!.centreline[0]!.x).toBeCloseTo(200, 0);
    expect(second!.centreline[0]!.x - first!.centreline[1]!.x).toBeCloseTo(50, 0);
    expect(polygonArea(first!.greens)).toBeCloseTo(400, 0);
  });

  it("joins a multipolygon outline that is split across several ways, whatever their order and direction", () => {
    // A fairway 40 m wide beside the hole, drawn as three ways: one reversed, none closed alone.
    const corner = [at(-20, 50), at(20, 50), at(20, 250), at(-20, 250)];
    const members = [
      { type: "way", role: "outer", geometry: [corner[2]!, corner[3]!, corner[0]!] },
      { type: "way", role: "outer", geometry: [corner[0]!, corner[1]!] },
      { type: "way", role: "outer", geometry: [corner[2]!, corner[1]!] },
      // An island in it, and a stray way that joins nothing: neither becomes a fairway.
      { type: "way", role: "inner", geometry: box(0, 150, 3) },
      { type: "way", role: "outer", geometry: [at(500, 500), at(510, 500)] },
    ];
    const course = parseOsmCourse({ elements: [way({ golf: "hole", ref: "1", par: "4" }, [at(0, 0), at(0, 300)]), { type: "relation", id: 7, tags: { golf: "fairway", type: "multipolygon" }, members }] }, "Split");
    expect(course.holes[0]!.fairways).toHaveLength(1);
    expect(polygonArea(course.holes[0]!.fairways)).toBeCloseTo(40 * 200, -1);
  });

  it("gives a hole the mown rough mapped round it, and only a strip of rough that covers the course", () => {
    const holes = [way({ golf: "hole", ref: "1", par: "4" }, [at(0, 0), at(0, 360)]), way({ golf: "hole", ref: "2", par: "4" }, [at(400, 0), at(400, 360)])];
    const mown = (east: number) => [at(east - 35, -20), at(east + 35, -20), at(east + 35, 390), at(east - 35, 390), at(east - 35, -20)];
    const own = parseOsmCourse({ elements: [...holes, way({ golf: "rough" }, mown(0)), way({ golf: "rough" }, mown(400))] }, "Fallback");
    for (const hole of own.holes) {
      // Each hole has its own, whole: 70 m by 410 m.
      expect(hole.rough).toHaveLength(1);
      expect(polygonArea(hole.rough!)).toBeCloseTo(70 * 410, -2);
      expect(polygonBounds(hole.rough!).minX).toBeCloseTo(hole.centreline[0]!.x - 35, 0);
    }

    // One area over the whole course, a kilometre across: each hole takes the band beside its own line.
    const field = [at(-300, -300), at(700, -300), at(700, 700), at(-300, 700), at(-300, -300)];
    const shared = parseOsmCourse({ elements: [...holes, way({ golf: "rough" }, field)] }, "Fallback");
    for (const hole of shared.holes) {
      const bounds = polygonBounds(hole.rough!);
      expect(bounds.maxX - bounds.minX).toBeCloseTo(120, 0);
      expect(bounds.maxY - bounds.minY).toBeCloseTo(360 + 120, 0);
    }

    // None mapped, none invented; and rough far from any hole is nobody's.
    expect(parseOsmCourse({ elements: holes }, "Fallback").holes.every((hole) => hole.rough!.length === 0)).toBe(true);
    expect(parseOsmCourse({ elements: [...holes, way({ golf: "rough" }, box(-400, 200, 20))] }, "Fallback").holes.every((hole) => hole.rough!.length === 0)).toBe(true);
  });

  it("keeps the forward tees up a hole's line, and not the next hole's tee by its green", () => {
    const first = way({ golf: "hole", ref: "1", par: "4" }, [at(0, 0), at(0, 360)]);
    const second = way({ golf: "hole", ref: "2", par: "4" }, [at(40, 380), at(400, 380)]);
    const course = parseOsmCourse({ elements: [first, second, way({ golf: "tee" }, box(0, -4, 5)), way({ golf: "tee" }, box(6, 90, 5)), way({ golf: "tee" }, box(-8, 150, 5)), way({ golf: "tee" }, box(40, 376, 5)), way({ golf: "tee" }, box(60, 120, 5)), way({ golf: "tee" }, box(10, 300, 5))] }, "Fallback");
    const [one, two] = course.holes;
    // The back tee, and the two up the line at 90 m and 150 m. Not the one 60 m to the side, nor the one near its own green.
    const up = one!.tees.map((tee) => polygonBounds([tee]).minY + 5).sort((a, b) => a - b);
    expect(up.map((y) => Math.round(y - up[0]!))).toEqual([0, 94, 154]);
    expect(one!.tees).toHaveLength(3);
    // The tee beside the first green is the second hole's own.
    expect(two!.tees).toHaveLength(1);
  });

  it("gives a hole the cart paths beside it, cut to its own stretch", () => {
    const first = way({ golf: "hole", ref: "1", par: "4" }, [at(0, 0), at(0, 360)]);
    const path = way({ golf: "cartpath" }, [at(20, -500), at(20, 900)]);
    const far = way({ golf: "cartpath" }, [at(300, 0), at(300, 360)]);
    const [hole] = parseOsmCourse({ elements: [first, path, far] }, "Fallback").holes;
    expect(hole!.paths).toHaveLength(1);
    const ys = hole!.paths![0]!.map((point) => point.y);
    // 45 m past each end of a 360 m line, not all 1400 m of the path.
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(400);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(450);
  });

  it("says where the trees are only when the map does", () => {
    const first = way({ golf: "hole", ref: "1", par: "4" }, [at(0, 0), at(0, 360)]);
    const second = way({ golf: "hole", ref: "2", par: "4" }, [at(2000, 0), at(2000, 360)]);
    const wood = way({ natural: "wood" }, [at(50, 0), at(250, 0), at(250, 360), at(50, 360), at(50, 0)]);
    const tree = { type: "node", id: 5, tags: { natural: "tree" }, ...at(-30, 100) };
    // Nothing mapped: nothing is said, and the trees may be invented.
    const bare = parseOsmCourse({ elements: [first, second] }, "Fallback").holes;
    expect(bare.map((hole) => [hole.woods, hole.trees])).toEqual([[undefined, undefined], [undefined, undefined]]);
    // One lone tree is a specimen, not a survey.
    expect(parseOsmCourse({ elements: [first, second, tree] }, "Fallback").holes[0]!.woods).toBeUndefined();

    const [wooded, open] = parseOsmCourse({ elements: [first, second, wood, tree] }, "Fallback").holes;
    expect(polygonArea(wooded!.woods!)).toBeCloseTo(200 * 360, -3);
    expect(wooded!.trees).toHaveLength(1);
    // The hole two kilometres off is on open ground, and the map says so.
    expect(open!.woods).toEqual([]);
    expect(open!.trees).toEqual([]);
  });
});

// Courses mapped the other common way: tees, fairways and greens, and no line for any hole.
describe("parseOsmCourse on a course with no hole lines", () => {
  const rect = (west: number, south: number, east: number, north: number) => [at(west, south), at(east, south), at(east, north), at(west, north), at(west, south)];
  const tee = (east: number, north: number, tags: Record<string, string> = {}) => way({ golf: "tee", ...tags }, box(east, north, 5));
  const green = (east: number, north: number, tags: Record<string, string> = {}) => way({ golf: "green", ...tags }, box(east, north, 12));
  const node = (tags: Record<string, string>, east: number, north: number) => ({ type: "node", id: 5, tags, ...at(east, north) });
  const parse = (...elements: unknown[]) => parseOsmCourse({ elements }, "Test");
  /** Where each hole starts and ends, to the metre, from the south-west corner of the fixture. */
  const routes = (course: ReturnType<typeof parse>, origin: { x: number; y: number }) => course.holes.map((hole) => [hole.centreline[0]!, hole.centreline.at(-1)!].map((point) => [Math.round(point.x - origin.x) + 0, Math.round(point.y - origin.y) + 0]));

  // Three holes in a loop: north, then east from beside the first green, then a short one back south.
  const loop = [tee(0, 0), way({ golf: "tee" }, box(0, 25, 4)), green(0, 300), tee(30, 320), green(330, 320), tee(350, 290), green(350, 120)];
  const looped = parse(...loop);
  // The back tee of the first hole, at the fixture's (0, 0).
  const corner = looped.holes[0]!.centreline[0]!;

  it("builds a hole from each green and the tees that play to it", () => {
    expect(routes(looped, corner)).toEqual([[[0, 0], [0, 300]], [[30, 320], [330, 320]], [[350, 290], [350, 120]]]);
    expect(looped.holes.map((hole) => [hole.number, hole.par, hole.yards])).toEqual([[1, 4, 328], [2, 4, 328], [3, 3, 186]]);
    expect(looped.attribution).toBe(OSM_ATTRIBUTION);
  });

  it("starts a hole at its back tee and keeps its forward tee", () => {
    expect(looped.holes.map((hole) => hole.tees.length)).toEqual([2, 1, 1]);
    expect(looped.holes.map((hole) => Math.round(polygonArea(hole.greens)))).toEqual([576, 576, 576]);
  });

  it("numbers the holes by walking from each green to the nearest tee, and says the numbers are a guess", () => {
    expect(looped.notice).toBe(NUMBERS_INFERRED_MESSAGE);
    // The walk starts at the tee nobody walks to: the one far from every other hole's green.
    expect(routes(parse(...[...loop].reverse()), corner)).toEqual(routes(looped, corner));
  });

  it("starts the walk at the clubhouse where one is mapped", () => {
    // Beside the third tee: that hole is played first, then the two it leads to.
    const course = parse(...loop, node({ golf: "clubhouse" }, 370, 300));
    expect(course.holes.map((hole) => hole.yards)).toEqual([186, 328, 328]);
    expect(course.holes.map((hole) => Math.round(hole.centreline[0]!.y - course.holes[1]!.centreline[0]!.y))).toEqual([290, 0, 320]);
  });

  it("takes hole numbers from the flags, the greens and the tees, and then has nothing to say", () => {
    const flagged = parse(...loop, node({ golf: "pin", ref: "3" }, 0, 300), node({ golf: "pin", ref: "1" }, 330, 320), node({ golf: "pin", ref: "2" }, 350, 120));
    expect(flagged.holes.map((hole) => [hole.number, hole.yards])).toEqual([[1, 328], [2, 186], [3, 328]]);
    expect(flagged.notice).toBeUndefined();
    // A flag's number wins over the green's own; a tee's is used where the green has none.
    const tagged = parse(tee(0, 0, { ref: "2" }), green(0, 300), tee(30, 320), green(330, 320, { ref: "9" }), node({ golf: "pin", ref: "1" }, 330, 320));
    expect(tagged.holes.map((hole) => [hole.number, Math.round(hole.centreline[0]!.y - tagged.holes[1]!.centreline[0]!.y)])).toEqual([[1, 320], [2, 0]]);
    expect(tagged.notice).toBeUndefined();
    // Some numbered, some not: the rest take the free numbers in the order they are walked.
    const partly = parse(tee(0, 0), green(0, 300, { ref: "2" }), tee(30, 320), green(330, 320), tee(350, 290), green(350, 120));
    expect(partly.holes.map((hole) => [hole.number, hole.yards])).toEqual([[1, 328], [2, 328], [3, 186]]);
    expect(Math.round(partly.holes[1]!.centreline[0]!.y - partly.holes[0]!.centreline[0]!.y)).toBe(-320);
    expect(partly.notice).toBe(NUMBERS_INFERRED_MESSAGE);
  });

  // Two holes side by side played in opposite directions, each tee 60 m from the other hole's green, and a par three beyond.
  const pair = [tee(0, 0), green(0, 350), tee(60, 350), green(60, 0)];
  const fairways = [way({ golf: "fairway" }, rect(-15, 80, 15, 300)), way({ golf: "fairway" }, rect(45, 50, 75, 270))];
  const short = [tee(150, 360), green(300, 360)];

  it("pairs tees and green by the fairway between them, and runs the hole through its middle", () => {
    // A practice green with no tee is no hole.
    const course = parse(...pair, ...fairways, ...short, green(-200, 0), node({ golf: "clubhouse" }, -20, -20));
    const origin = course.holes[0]!.centreline[0]!;
    // Played in the order that walks least and ends by the clubhouse: the short hole second, not last.
    expect(routes(course, origin)).toEqual([[[0, 0], [0, 350]], [[150, 360], [300, 360]], [[60, 350], [60, 0]]]);
    expect(course.holes.map((hole) => [hole.number, hole.par, hole.centreline.length, hole.fairways.length])).toEqual([[1, 4, 3, 1], [2, 3, 2, 0], [3, 4, 3, 1]]);
    const [, middle] = course.holes[0]!.centreline;
    // Each on its own, to the nearest metre: rounded and compared as a pair, a middle a hair to the west is -0, which is not 0.
    expect(middle!.x - origin.x).toBeCloseTo(0, 0);
    expect(middle!.y - origin.y).toBeCloseTo(190, 0);
    expect(polygonArea(course.holes[0]!.fairways)).toBeCloseTo(30 * 220, -1);
    expect(course.holes.flatMap((hole) => hole.greens)).toHaveLength(3);
  });

  it("pairs tees and green that carry the same number, whatever lies nearer", () => {
    const course = parse(tee(0, 0, { ref: "1" }), green(0, 350, { ref: "1" }), tee(60, 350, { ref: "2" }), green(60, 0, { ref: "2" }));
    expect(course.holes.map((hole) => [hole.number, hole.yards])).toEqual([[1, 383], [2, 383]]);
    expect(course.notice).toBeUndefined();
  });

  it("keeps tees apart that are tagged with different holes, however close they stand", () => {
    // Two tees 12 m apart, playing in opposite directions.
    const course = parse(tee(0, 0, { ref: "1" }), tee(22, 0, { ref: "2" }), green(0, 300, { ref: "1" }), green(22, -300, { ref: "2" }));
    expect(course.holes.map((hole) => [hole.number, hole.tees.length, Math.round(hole.centreline.at(-1)!.y - hole.centreline[0]!.y)])).toEqual([[1, 1, 300], [2, 1, -300]]);
  });

  it("settles an ambiguous pairing the same way in any element order", () => {
    // One tee exactly as far from two greens: the western green gets it, the other is left out.
    const tied = [green(100, 150), tee(0, 0), green(-100, 150)];
    const course = parse(...tied);
    expect(course.holes).toHaveLength(1);
    expect(Math.round(course.holes[0]!.centreline.at(-1)!.x - course.holes[0]!.centreline[0]!.x)).toBe(-100);
    expect(parse(...[...tied].reverse())).toEqual(course);
    // With no fairways, opposite holes pair by nearness: wrong for golf, but the same every time.
    expect(parse(...[...pair].reverse())).toEqual(parse(...pair));
    const elements = [...pair, ...fairways, ...short, ...loop.map((element) => ({ ...element, geometry: element.geometry.map((point) => ({ lat: point.lat + 0.02, lon: point.lon })) }))];
    const dealt = [0, 1, 2].flatMap((start) => elements.filter((_, index) => index % 3 === start)).reverse();
    expect(parse(...dealt)).toEqual(parse(...elements));
    // The loop's two long holes have no fairway on a course that maps fairways, and are not guessed at.
    expect(parse(...elements).holes).toHaveLength(4);
  });

  // Each of these is something a real course mapped this way got wrong at first.
  it("gives a hole every tee and fairway with its number, and takes an unnumbered green for a practice green", () => {
    const course = parse(
      tee(0, 0, { ref: "1" }),
      // A forward tee 120 m up the hole, and a fairway tagged as the hole's.
      tee(0, 120, { ref: "1" }),
      way({ golf: "fairway", ref: "1" }, rect(-15, 150, 15, 330)),
      green(0, 400, { ref: "1" }),
      tee(100, 400, { ref: "2" }),
      green(100, 0, { ref: "2" }),
      // A practice green with a tee 100 m from it: a hole anywhere else, but most greens here are numbered.
      green(60, -20),
      tee(60, -120),
    );
    expect(course.holes.map((hole) => [hole.number, hole.yards, hole.tees.length, hole.fairways.length, hole.centreline.length])).toEqual([[1, 437, 2, 1, 3], [2, 437, 1, 0, 2]]);
    expect(course.notice).toBeUndefined();
  });

  it("does not let a tee with no number join the tees of two numbered holes", () => {
    const course = parse(tee(0, 0, { ref: "1" }), tee(0, 30), tee(0, 60, { ref: "2" }), green(0, -300, { ref: "1" }), green(0, 360, { ref: "2" }));
    // It goes to one hole or the other; each keeps its own.
    expect(course.holes.map((hole) => hole.number)).toEqual([1, 2]);
    expect(course.holes.map((hole) => hole.tees.length).sort()).toEqual([1, 2]);
    expect(course.holes.map((hole) => Math.round(hole.centreline.at(-1)!.y - course.holes[0]!.centreline.at(-1)!.y))).toEqual([0, 660]);
  });

  it("does not let a driving range's tee line join the tees either side of it", () => {
    const course = parse(tee(0, 0), way({ golf: "tee" }, rect(15, -20, 65, 20)), tee(80, 0), green(0, 300), green(80, -300));
    expect(course.holes).toHaveLength(2);
    expect(course.holes.map((hole) => hole.yards)).toEqual([328, 328]);
  });

  it("lets a hole's main fairway choose its tees before the scrap of fairway by the green does", () => {
    // The scrap lies as well between the green and the next hole's tee beside it, and nearer both.
    const course = parse(tee(0, 0), way({ golf: "fairway" }, rect(-15, 120, 15, 330)), way({ golf: "fairway" }, rect(-40, 385, -15, 405)), green(0, 400), tee(-90, 400), way({ golf: "fairway" }, rect(-105, 520, -75, 730)), green(-90, 800));
    expect(routes(course, course.holes[0]!.centreline[0]!)).toEqual([[[0, 0], [0, 400]], [[-90, 400], [-90, 800]]]);
  });

  it("does not bend a hole's line through a fairway that lies beside it", () => {
    const hole = parse(tee(0, 0), way({ golf: "fairway" }, rect(-15, 100, 15, 320)), way({ golf: "fairway" }, rect(60, 200, 90, 360)), green(0, 400)).holes[0]!;
    expect(hole.centreline.map((point) => Math.round(point.x - hole.centreline[0]!.x) + 0)).toEqual([0, 0, 0]);
  });

  it("starts a hole at its back tees when the fairway found only the forward ones", () => {
    // A row of tees 150 m long, in two groups 60 m apart, and a tee 90 m up the hole beside its line.
    const hole = parse(tee(0, 0), tee(0, 30), tee(0, 100), tee(20, 190), way({ golf: "fairway" }, rect(-15, 250, 15, 480)), green(0, 550)).holes[0]!;
    expect(hole.tees).toHaveLength(4);
    expect(hole.yards).toBe(Math.round(550 * 1.0936));
    expect(hole.par).toBe(5);
  });

  it("does not give a stray forward tee a practice green to play to", () => {
    // The tee 150 m up the first hole is nearer the practice green than any other; it is the hole's all the same.
    const course = parse(tee(0, 0), tee(15, 150), way({ golf: "fairway" }, rect(-15, 200, 15, 330)), green(0, 400), green(110, 150));
    expect(course.holes).toHaveLength(1);
    expect(course.holes[0]!.tees).toHaveLength(2);
  });

  it("mends the walk so that no hole is left to trek back for", () => {
    // After the first green the nearest tee is the third hole's, 50 m off; the second's is 120 m. Taking the
    // nearest means walking back across the course for the hole passed over, and further home at the end.
    const course = parse(
      tee(0, 0),
      way({ golf: "fairway" }, rect(-15, 120, 15, 330)),
      green(0, 400),
      tee(0, 520),
      way({ golf: "fairway" }, rect(120, 505, 380, 535)),
      green(400, 520),
      tee(50, 400),
      way({ golf: "fairway" }, rect(120, 385, 380, 415)),
      green(450, 400),
      node({ golf: "clubhouse" }, -30, -30),
    );
    expect(routes(course, course.holes[0]!.centreline[0]!)).toEqual([[[0, 0], [0, 400]], [[0, 520], [400, 520]], [[50, 400], [450, 400]]]);
  });

  it("still says so when there are no tees, no greens, or none far enough apart to be a hole", () => {
    expect(() => parse(green(0, 300), green(330, 320), fairways[0])).toThrow(/no hole-by-hole layout/);
    expect(() => parse(tee(0, 0), tee(30, 320), fairways[0])).toThrow(/no hole-by-hole layout/);
    expect(() => parse(tee(0, 0), green(0, 40))).toThrow(/no hole-by-hole layout/);
    expect(() => parse(way({ golf: "tee" }, [at(0, 0), at(5, 0)]), way({ golf: "green" }, [at(0, 300), at(5, 300)]))).toThrow(/no hole-by-hole layout/);
  });

  it("leaves a course with hole lines exactly as it was", () => {
    // One line is enough: tees and greens elsewhere on the course do not become holes of their own.
    const course = parse(way({ golf: "hole", ref: "1" }, [at(0, 0), at(0, 300)]), ...loop);
    expect(course.holes).toHaveLength(1);
    expect(course.notice).toBeUndefined();
  });

  it("produces holes the composition can build", () => {
    const config = { ...DEFAULT_FRAME, shape: "bauble" as const };
    const frame = buildFrame(config);
    const course = parse(...pair, ...fairways, ...short);
    for (const candidate of course.holes) {
      const plan = planOrnament(composeHole(candidate, { title: course.name, showYardage: true, trees: true }, frameContext(frame)), config);
      expect(plan.warnings.filter((warning) => warning.code !== "empty-region"), `hole ${candidate.number}`).toEqual([]);
      expect(plan.pieces.some((piece) => piece.id === "green")).toBe(true);
    }
  });
});
