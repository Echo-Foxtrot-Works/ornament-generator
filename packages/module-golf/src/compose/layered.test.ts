import { describe, expect, it } from "vitest";
import { buildFrame, clipPolygons, DEFAULT_FRAME, evenOddPolygons, FRAME_SHAPES, frameContext, offsetPolygons, planOrnament, pointInPolygons, polygonArea, polygonBounds, ringCentroid, unionPolygons, type FrameConfigV1, type FrameShape, type Point2D, type Polygon } from "@ornaments/core";
import type { HoleModel } from "../model.ts";
import { proceduralCourse } from "../source/procedural.ts";
import { composeLayeredHole } from "./layered.ts";

const options = { title: "Pine Hollow", showYardage: true, trees: true };
const ROUND: readonly FrameShape[] = ["disc", "bauble"];
const build = (hole: HoleModel, sizeMm = 90, chosen = options, shape: FrameShape = "disc") => {
  const frame: FrameConfigV1 = { ...DEFAULT_FRAME, shape, sizeMm };
  const design = composeLayeredHole(hole, chosen, frameContext(buildFrame(frame)));
  return { design, plan: planOrnament(design, frame) };
};

// Course space: metres, north up.
const box = (x: number, y: number, halfWidth: number, halfHeight = halfWidth): Polygon => ({ outer: [{ x: x - halfWidth, y: y - halfHeight }, { x: x + halfWidth, y: y - halfHeight }, { x: x + halfWidth, y: y + halfHeight }, { x: x - halfWidth, y: y + halfHeight }], holes: [] });
const hole = (centreline: Point2D[], parts: Partial<HoleModel>): HoleModel => ({ number: 7, par: 3, yards: 100, centreline, tees: [], fairways: [], greens: [], bunkers: [], water: [], ...parts });

/** What every hole must come out as, whatever it looks like and whatever shape it is built on. */
function expectSound(model: HoleModel, sizeMm: number, shape: FrameShape, where: string) {
  const { design, plan } = build(model, sizeMm, options, shape);
  const pieces = (id: string) => plan.pieces.filter((piece) => piece.id === id || new RegExp(`^${id}-\\d+$`).test(piece.id));
  const region = (id: string) => design.regions.find((candidate) => candidate.id === id);

  // The planner may say it left a hazard out, and nothing else.
  expect(plan.warnings.filter((warning) => !(warning.code === "empty-region" && (warning.regionId === "water" || warning.regionId === "bunker"))).map((warning) => warning.message), where).toEqual([]);

  // Two plates: the rough, whole, and the frame plate in one piece, ring and panel. Nothing else is a plate.
  const [back, frame] = plan.pieces;
  expect(plan.pieces.filter((piece) => piece.kind === "plate").map((piece) => `${piece.id}:${piece.material}`), where).toEqual(["back:rough", "frame:rim"]);
  expect(back!.polygons, where).toEqual(plan.frame.silhouette);
  expect(frame!.polygons, where).toHaveLength(1);
  expect(polygonArea(frame!.polygons), where).toBeGreaterThan(polygonArea(plan.frame.ring) + 50);

  // The hole, inside the ring at the frame plate's level: bare wood, in one piece per mapped part, with no
  // holes, clear of the ring. Nothing small is cut: no green, tee, bunker or water piece.
  const fairway = pieces("hole");
  expect(fairway.length, where).toBeGreaterThan(0);
  expect(fairway.flatMap((piece) => piece.polygons.flatMap((polygon) => polygon.holes)), where).toEqual([]);
  expect(fairway.every((piece) => piece.material === "frame"), where).toBe(true);
  const level = unionPolygons(...plan.pieces.filter((piece) => piece.layer === "frame").map((piece) => piece.polygons));
  const ground = fairway.flatMap((piece) => piece.polygons);
  expect(polygonArea(clipPolygons(offsetPolygons(ground, 2), plan.frame.window, "difference")), where).toBeLessThan(0.05);
  expect(polygonArea(clipPolygons(ground, frame!.polygons, "intersection")), where).toBeLessThan(0.05);
  expect(plan.pieces.map((piece) => piece.id).filter((id) => /^(green|tee|bunker|water)/.test(id)), where).toEqual([]);
  expect(plan.pieces.filter((piece) => piece.kind === "loose").length, where).toBe(fairway.length + 1);

  // Instead they are areas of it to colour by hand, each scored round, all of each on bare wood and none on the dyed rough or the rim.
  const paints = fairway.flatMap((piece) => piece.paints);
  for (const [id, mapped] of [["green", model.greens], ["tee", model.tees]] as const) {
    const drawn = region(id)?.polygons ?? [];
    // A second green or tee, mapped beyond the first, may fall under a round or pointed rim. The one played is always there.
    expect(drawn.length, `${where} ${id}`).toBeGreaterThanOrEqual(Math.min(1, mapped.length));
    if (!drawn.length) continue;
    expect(region(id)!.attach, `${where} ${id}`).toBe("paint");
    const marked = paints.filter((paint) => paint.id === id).flatMap((paint) => paint.polygons);
    expect(polygonArea(marked) / polygonArea(unionPolygons(drawn)), `${where} ${id}`).toBeGreaterThan(0.99);
  }
  for (const id of ["water", "bunker"]) {
    const drawn = region(id)?.polygons ?? [];
    if (drawn.length) expect(polygonArea(paints.filter((paint) => paint.id === id).flatMap((paint) => paint.polygons)) / polygonArea(unionPolygons(drawn)), `${where} ${id}`).toBeGreaterThan(0.99);
  }
  expect([back!, frame!].flatMap((piece) => piece.paints), where).toEqual([]);
  // All of each on the piece. (A lake that runs to the edge of the room has no margin of wood there; anything else has.)
  expect(polygonArea(clipPolygons(paints.flatMap((paint) => paint.polygons), ground, "difference")), where).toBeLessThan(0.05);
  expect(fairway.reduce((total, piece) => total + piece.scores.length, 0), where).toBeGreaterThanOrEqual(paints.length);

  // The plaque: one piece, resting on the frame plate, clear of the hole.
  const plaque = pieces("plaque");
  expect(plaque, where).toHaveLength(1);
  expect(plaque[0]!.material, where).toBe("lettering");
  expect(plaque[0]!.polygons[0]!.holes, where).toEqual([]);
  // Nearly all of it: only what hangs over the edge has nothing under it.
  expect(polygonArea(clipPolygons(plaque[0]!.polygons, level, "intersection")) / polygonArea(plaque[0]!.polygons), where).toBeGreaterThan(0.8);
  // And none of the plate under it shows past its top edge.
  expect(polygonArea(clipPolygons(clipPolygons(frame!.polygons, plaque[0]!.polygons, "difference"), [{ outer: [{ x: -500, y: -500 }, { x: 500, y: -500 }, { x: 500, y: polygonBounds(plaque[0]!.polygons).minY + 1 }, { x: -500, y: polygonBounds(plaque[0]!.polygons).minY + 1 }], holes: [] }], "intersection")) - polygonArea(clipPolygons(plan.frame.ring, [{ outer: [{ x: -500, y: -500 }, { x: 500, y: -500 }, { x: 500, y: polygonBounds(plaque[0]!.polygons).minY + 1 }, { x: -500, y: polygonBounds(plaque[0]!.polygons).minY + 1 }], holes: [] }], "intersection")), where).toBeLessThan(0.5);
  // The tee, the fairway and the green stay out from under it. A hazard need not: see the lake test below.
  const playedAreas = paints.filter((paint) => paint.id === "green" || paint.id === "tee").flatMap((paint) => paint.polygons);
  expect(polygonArea(clipPolygons(plaque[0]!.polygons, playedAreas, "intersection")), where).toBe(0);
  // Its face is engraved but for the letters: more than a third of it dark, more than a tenth bare, and a scored line round every letter and counter.
  const engraved = polygonArea(plaque[0]!.fills) / polygonArea(plaque[0]!.polygons);
  expect(engraved, where).toBeGreaterThan(0.35);
  expect(engraved, where).toBeLessThan(0.9);
  const letters = design.engravings.find((engraving) => engraving.id === "plaque-edge")!.paths;
  expect(letters.length, where).toBeGreaterThanOrEqual(`Hole${model.number}`.length);
  expect(plaque[0]!.scores.length, where).toBeGreaterThanOrEqual(letters.length);
  // On a round ornament it is wider than the body it lies on.
  if (ROUND.includes(shape)) expect(polygonArea(clipPolygons(plaque[0]!.polygons, plan.frame.silhouette, "difference")), where).toBeGreaterThan(1);

  // The number that pairs the two plates: all of it on each, and on nothing else. On the back plate it is
  // under the frame plate, and on the frame plate under the plaque, so nothing shows it once they are glued.
  const mark = evenOddPolygons(design.engravings.find((engraving) => engraving.id === "mark-frame")!.paths);
  expect(design.engravings.find((engraving) => engraving.id === "mark-back"), where).toMatchObject({ layer: "back", kind: "fill" });
  expect(polygonArea(mark), where).toBeGreaterThan(0.5);
  expect(polygonArea(back!.fills) / polygonArea(mark), where).toBeCloseTo(1, 3);
  expect(polygonArea(clipPolygons(frame!.fills, mark, "intersection")) / polygonArea(mark), where).toBeCloseTo(1, 3);
  expect(polygonArea(clipPolygons(mark, frame!.polygons, "difference")), where).toBeLessThan(1e-3);
  expect(polygonArea(clipPolygons(mark, plaque[0]!.polygons, "difference")), where).toBeLessThan(1e-3);
  expect(fairway.flatMap((piece) => piece.fills), where).toEqual([]);
  /** What is engraved on the frame plate to be read: everything but that number. */
  const shownFills = clipPolygons(frame!.fills, mark, "difference");

  // The details: along the top of the ring on a round ornament, in a line on the panel on any other. On the frame plate either way, all of it.
  const details = `Pine Hollow · Par ${model.par}${model.yards ? ` · ${model.yards} yds` : ""}`;
  const curved = design.engravings.find((engraving) => engraving.id === "details");
  if (ROUND.includes(shape)) {
    expect(design.texts, where).toEqual([]);
    expect(curved, where).toMatchObject({ layer: "frame", kind: "fill" });
    expect(polygonArea(shownFills) / polygonArea(evenOddPolygons(curved!.paths)), where).toBeCloseTo(1, 3);
    expect(polygonArea(clipPolygons(shownFills, plan.frame.ring, "difference")), where).toBeLessThan(1e-3);
  } else {
    expect(curved, where).toBeUndefined();
    expect(frame!.texts.map((text) => `${text.text}:${text.clipped}`), where).toEqual([`${details}:0`]);
    // Not hidden under the plaque.
    expect(polygonArea(clipPolygons(shownFills, plaque[0]!.polygons, "intersection")), where).toBeLessThan(0.05);
  }
}

describe("composeLayeredHole", () => {
  it.each(FRAME_SHAPES)("builds every hole of several invented courses on a %s", (shape) => {
    for (const [seed, sizeMm] of [[1, 90], [1225, 50], [9999, 150]] as const) {
      for (const candidate of proceduralCourse("Test", 18, seed).holes) expectSound(candidate, sizeMm, shape, `seed ${seed} hole ${candidate.number} on a ${shape} at ${sizeMm}`);
    }
  }, 60_000);

  // What OpenStreetMap really holds: features drawn where they are, and a hole line that only roughly joins them.
  it.each(Object.entries({
    "a par 3 with no fairway": hole([{ x: 0, y: 0 }, { x: 0, y: 140 }], { tees: [box(0, -3, 4)], greens: [box(0, 140, 8)] }),
    "a green mapped 25 m beside the end of the line": hole([{ x: 0, y: 0 }, { x: 0, y: 97 }], { tees: [box(0, -3, 4)], greens: [box(25, 97, 8)] }),
    "a fairway drawn 75 m off the straight line": hole([{ x: 0, y: 0 }, { x: 0, y: 300 }], { par: 4, tees: [box(0, -3, 4)], greens: [box(0, 300, 9)], fairways: [box(75, 150, 15, 100)] }),
    "two tees and a second green": hole([{ x: 0, y: 0 }, { x: 0, y: 150 }], { tees: [box(0, 0, 4), box(-18, 12, 4)], greens: [box(0, 150, 8), box(10, 190, 7)] }),
    "a lake far longer than the hole": hole([{ x: 0, y: 0 }, { x: 0, y: 150 }], { tees: [box(0, -3, 4)], greens: [box(0, 150, 8)], water: [box(40, 75, 20, 600)] }),
    "a line with no length": hole([{ x: 0, y: 0 }, { x: 0, y: 0 }], { greens: [box(0, 0, 8)] }),
    "a sharp dogleg": hole([{ x: 0, y: 0 }, { x: 0, y: 220 }, { x: 150, y: 260 }], { par: 4, yards: 415, tees: [box(0, -3, 4)], greens: [box(150, 260, 9)], fairways: [box(0, 140, 14, 80), box(75, 235, 70, 14)] }),
  }))("builds %s", (name, model) => {
    for (const shape of FRAME_SHAPES) for (const sizeMm of [50, 90, 150]) expectSound(model, sizeMm, shape, `${name} on a ${shape} at ${sizeMm}`);
  }, 60_000);

  it("gives every hole of a set the same back plate, and the same frame plate but for hazards and number", () => {
    const course = proceduralCourse("Test", 18, 1225);
    const first = build(course.holes[0]!);
    for (const candidate of course.holes.slice(1)) expect(build(candidate).plan.pieces[0]!.polygons, `hole ${candidate.number}`).toEqual(first.plan.pieces[0]!.polygons);
  });

  it("sets the number at the foot of a disc, so the plaque hangs over the edge on both sides, and leaves the hole most of the face", () => {
    const { plan } = build(proceduralCourse("Test", 18, 1225).holes[0]!);
    const plaque = plan.pieces.find((piece) => piece.id === "plaque")!;
    const body = polygonBounds(plan.frame.body);
    expect(polygonBounds(plaque.polygons).minY).toBeGreaterThan(10);
    expect(polygonBounds(plaque.polygons).maxY).toBeLessThan(body.maxY);
    const over = clipPolygons(plaque.polygons, plan.frame.silhouette, "difference").filter((part) => polygonArea([part]) > 1);
    expect(over.map((part) => Math.sign(ringCentroid(part.outer).x)).sort()).toEqual([-1, 1]);
    const fairway = polygonBounds(plan.pieces.filter((piece) => piece.id.startsWith("hole")).flatMap((piece) => piece.polygons));
    expect(fairway.maxY - fairway.minY).toBeGreaterThan(0.5 * 90);
  });

  it("leaves the letters bare and engraves their counters", () => {
    const { plan } = build(hole([{ x: 0, y: 0 }, { x: 0, y: 140 }], { number: 8, tees: [box(0, -3, 4)], greens: [box(0, 140, 8)] }));
    const plaque = plan.pieces.find((piece) => piece.id === "plaque")!;
    const bounds = polygonBounds(plaque.polygons);
    // Across the middle of the plaque, the line of sight passes from engraved ground to bare letter and back many times.
    const y = (bounds.minY + bounds.maxY) / 2;
    let changes = 0;
    let last = false;
    for (let x = bounds.minX; x <= bounds.maxX; x += 0.2) {
      const dark = pointInPolygons({ x, y }, plaque.fills);
      if (dark !== last) changes += 1;
      last = dark;
    }
    expect(changes).toBeGreaterThanOrEqual(10);
    // The edge of the plaque is ground, not letter.
    expect(pointInPolygons({ x: bounds.minX + 1.2, y }, plaque.fills)).toBe(true);
  });

  it("says less when there is less to say", () => {
    const model = proceduralCourse("Test", 9, 7).holes[0]!;
    const bare = build(model, 90, { title: " ", showYardage: false, trees: false }, "arch");
    expect(bare.plan.pieces[1]!.texts.map((text) => text.text)).toEqual([`Par ${model.par}`]);
    expect(bare.design.engravings.some((engraving) => engraving.id === "trees")).toBe(false);
  });

  it("sets a long course name smaller: to the panel on an arch, to the arc it may use on a disc", () => {
    const model = proceduralCourse("Test", 9, 7).holes[0]!;
    const long = { ...options, title: "The Royal and Ancient Golf Club of St Andrews" };
    const line = (built: ReturnType<typeof build>) => built.plan.pieces[1]!.texts[0]!;
    const arch = build(model, 90, long, "arch");
    expect(arch.plan.warnings).toEqual([]);
    expect(line(arch).sizeMm).toBeLessThan(line(build(model, 90, options, "arch")).sizeMm);

    const height = (built: ReturnType<typeof build>) => {
      const ring = built.design.engravings.find((engraving) => engraving.id === "details")!.paths[0]!;
      return Math.max(...ring.map((point) => Math.hypot(point.x, point.y))) - Math.min(...ring.map((point) => Math.hypot(point.x, point.y)));
    };
    const disc = build(model, 90, long);
    expect(disc.plan.warnings).toEqual([]);
    expect(height(disc)).toBeLessThan(height(build(model)));
    const pairing = evenOddPolygons(disc.design.engravings.find((engraving) => engraving.id === "mark-frame")!.paths);
    expect(polygonArea(clipPolygons(disc.plan.pieces[1]!.fills, pairing, "difference")) / polygonArea(evenOddPolygons(disc.design.engravings.find((engraving) => engraving.id === "details")!.paths))).toBeCloseTo(1, 3);
  });

  it("engraves trees on the rough, whole, clear of what is glued on it and of the ring", () => {
    const { design, plan } = build(proceduralCourse("Test", 18, 1225).holes[0]!);
    const drawn = design.engravings.find((engraving) => engraving.id === "trees")!;
    expect(drawn.layer).toBe("back");
    expect(drawn.paths.length).toBeGreaterThan(10);
    const covered = unionPolygons(...plan.pieces.slice(1).map((piece) => piece.polygons));
    for (const tree of drawn.paths) expect(tree.every((point) => !pointInPolygons(point, covered))).toBe(true);
  });

  it("carries a lake that runs past the tee on under the plaque, instead of ending it at a straight edge", () => {
    // A par 3 played along a lake that begins beside the green and goes on 150 m behind the tee.
    const model = hole([{ x: 0, y: 0 }, { x: 0, y: 150 }], { tees: [box(0, -3, 4)], greens: [box(0, 150, 8)], water: [box(-30, 20, 18, 170)] });
    for (const shape of FRAME_SHAPES) {
      const { plan } = build(model, 90, options, shape);
      expect(plan.warnings, shape).toEqual([]);
      const piece = plan.pieces.filter((candidate) => candidate.id.startsWith("hole"));
      const plaque = plan.pieces.find((candidate) => candidate.id === "plaque")!;
      const water = piece.flatMap((candidate) => candidate.paints).filter((paint) => paint.id === "water").flatMap((paint) => paint.polygons);
      // The water, and the piece it is on, pass under the plaque's top edge: no edge of either shows above it.
      const top = polygonBounds(plaque.polygons).minY;
      expect(polygonBounds(water).maxY, shape).toBeGreaterThan(top + 2);
      expect(polygonArea(clipPolygons(water, plaque.polygons, "intersection")), shape).toBeGreaterThan(5);
      // The frame plate makes room: the two never share a place, and together they still hold the plaque up.
      const frame = plan.pieces[1]!;
      expect(frame.polygons, shape).toHaveLength(1);
      expect(polygonArea(clipPolygons(piece.flatMap((candidate) => candidate.polygons), frame.polygons, "intersection")), shape).toBeLessThan(0.05);
      const under = unionPolygons(frame.polygons, ...piece.map((candidate) => candidate.polygons));
      expect(polygonArea(clipPolygons(plaque.polygons, under, "intersection")) / polygonArea(plaque.polygons), shape).toBeGreaterThan(0.8);
      // The tee is still in view, above the plaque.
      const tee = piece.flatMap((candidate) => candidate.paints).filter((paint) => paint.id === "tee").flatMap((paint) => paint.polygons);
      expect(polygonBounds(tee).maxY, shape).toBeLessThan(top);
    }
  });

  it("draws water round a bunker that lies in it or across its edge, never one outline through the other", () => {
    // A pond beside the fairway with one bunker on its shore, half in the water, and one wholly inside it.
    const model = hole([{ x: 0, y: 0 }, { x: 0, y: 300 }], { par: 4, tees: [box(0, -3, 4)], greens: [box(0, 300, 9)], fairways: [box(0, 160, 16, 110)], water: [box(60, 150, 40, 60)], bunkers: [box(20, 195, 6), box(62, 140, 5)] });
    for (const shape of FRAME_SHAPES) {
      const { plan } = build(model, 90, options, shape);
      expect(plan.warnings, shape).toEqual([]);
      const paints = plan.pieces.filter((piece) => piece.id.startsWith("hole")).flatMap((piece) => piece.paints);
      const of = (id: string) => paints.filter((paint) => paint.id === id).flatMap((paint) => paint.polygons);
      // Both bunkers are whole: two shapes with no bite out of them.
      expect(of("bunker"), shape).toHaveLength(2);
      expect(of("bunker").flatMap((polygon) => polygon.holes), shape).toEqual([]);
      // The water gives way: it shares no area with the sand, and stays clear of it by half a millimetre and more.
      expect(polygonArea(of("water")), shape).toBeGreaterThan(20);
      expect(polygonArea(clipPolygons(of("water"), offsetPolygons(of("bunker"), 0.5), "intersection")), shape).toBe(0);
      // So the bunker inside the pond is an island in it, and the one on the shore a notch in its edge.
      expect(of("water").flatMap((polygon) => polygon.holes), shape).toHaveLength(1);
    }
  });

  it("keeps every two areas to be coloured apart, on every hole of several invented courses", () => {
    for (const seed of [1, 7, 42, 1225, 9999]) {
      for (const candidate of proceduralCourse("Test", 18, seed).holes) {
        const areas = build(candidate).plan.pieces.flatMap((piece) => piece.paints);
        for (const [index, area] of areas.entries()) {
          for (const other of areas.slice(index + 1)) {
            // Two bunkers, or two tees, may run together: they are one colour. Anything else may not touch.
            if (other.id === area.id) continue;
            expect(polygonArea(clipPolygons(offsetPolygons(area.polygons, 0.25), other.polygons, "intersection")), `seed ${seed} hole ${candidate.number}: ${area.id} and ${other.id}`).toBe(0);
          }
        }
      }
    }
  }, 60_000);

  it("draws trees as canopies and conifers, each one closed line no larger than it claims", () => {
    const { design } = build(proceduralCourse("Test", 18, 1225).holes[0]!);
    const drawn = design.engravings.find((engraving) => engraving.id === "trees")!.paths;
    const shapes = drawn.map((path) => {
      expect(path.at(-1)).toEqual(path[0]);
      const ring = path.slice(0, -1);
      const centre = { x: ring.reduce((sum, point) => sum + point.x, 0) / ring.length, y: ring.reduce((sum, point) => sum + point.y, 0) / ring.length };
      const reach = ring.map((point) => Math.hypot(point.x - centre.x, point.y - centre.y));
      return { points: ring.length, widest: Math.max(...reach), narrowest: Math.min(...reach) };
    });
    // A conifer is a star of 7 to 9 points, so 14 to 18 corners; a broadleaf has 5 to 7 lobes of six steps each.
    const conifers = shapes.filter((shape) => shape.points <= 18);
    const broadleaves = shapes.filter((shape) => shape.points >= 30);
    expect(conifers.length + broadleaves.length).toBe(shapes.length);
    expect(conifers.length).toBeGreaterThan(3);
    expect(broadleaves.length).toBeGreaterThan(3);
    for (const shape of shapes) {
      expect(shape.widest).toBeLessThanOrEqual(2.3 + 1e-6);
      expect(shape.widest).toBeGreaterThanOrEqual(1.3 - 0.05);
      // Not a circle: the outline comes in well short of its widest reach between lobes or boughs.
      expect(shape.narrowest / shape.widest).toBeLessThan(0.8);
      expect(shape.narrowest / shape.widest).toBeGreaterThan(0.45);
    }
    // No two alike in size and kind, and the same hole gives the same trees every time.
    expect(new Set(shapes.map((shape) => `${shape.points}:${shape.widest.toFixed(3)}`)).size).toBeGreaterThan(shapes.length * 0.8);
    expect(build(proceduralCourse("Test", 18, 1225).holes[0]!).design.engravings.find((engraving) => engraving.id === "trees")!.paths).toEqual(drawn);
  });

  it("marks water and sand for colouring on the hole's own piece, also where they lie beside the fairway", () => {
    const pond = hole([{ x: 0, y: 0 }, { x: 0, y: 300 }], { par: 4, tees: [box(0, -3, 4)], greens: [box(0, 300, 9)], fairways: [box(0, 160, 16, 110)], water: [box(45, 150, 14, 30)], bunkers: [box(-40, 220, 8)] });
    const { plan } = build(pond);
    const piece = plan.pieces.filter((candidate) => candidate.id.startsWith("hole"));
    expect(piece).toHaveLength(1);
    expect(piece[0]!.paints.map((paint) => `${paint.id}:${paint.material}`).sort()).toEqual(["bunker:sand", "carry:rough", "green:green", "tee:tee", "water:water"]);
    // The piece reaches out to take them in, so none of the colour has to go on dyed wood.
    for (const paint of piece[0]!.paints) expect(polygonArea(clipPolygons(paint.polygons, piece[0]!.polygons, "difference")), paint.id).toBeLessThan(1e-6);
    // The flag is scored on the green, on that same piece.
    const green = polygonBounds(piece[0]!.paints.find((paint) => paint.id === "green")!.polygons);
    expect(piece[0]!.scores.some((line) => line.length === 4 && line.every((point) => point.x >= green.minX - 1 && point.x <= green.maxX + 3 && point.y >= green.minY - 4 && point.y <= green.maxY + 1))).toBe(true);
  });

  it("scores the edge of the mown rough on the back plate and keeps the trees outside it", () => {
    const parts = { par: 4 as const, yards: 400, tees: [box(0, 0, 6)], fairways: [box(0, 190, 16, 120)], greens: [box(0, 360, 10)] };
    const line = [{ x: 0, y: 0 }, { x: 0, y: 360 }];
    const bare = build(hole(line, parts));
    const mown = build(hole(line, { ...parts, rough: [box(0, 180, 60, 210)] }));

    // No rough on the map: nothing is drawn for it, and the hole is fitted as before.
    expect(bare.design.engravings.some((engraving) => engraving.id === "rough")).toBe(false);
    const piece = (built: typeof bare) => built.design.regions.find((region) => region.id === "hole")!.polygons;
    expect(piece(mown)).toEqual(piece(bare));

    const edge = mown.design.engravings.find((engraving) => engraving.id === "rough")!;
    expect(edge).toMatchObject({ layer: "back", kind: "line" });
    const points = edge.paths.flat();
    expect(points.length).toBeGreaterThan(20);
    // Scored where the back plate shows: inside the window, and not under the hole or the plaque.
    const glued = [...piece(mown), ...mown.design.regions.find((region) => region.id === "plaque")!.polygons];
    for (const point of points) {
      expect(pointInPolygons(point, mown.plan.frame.window)).toBe(true);
      expect(pointInPolygons(point, offsetPolygons(glued, -0.1))).toBe(false);
    }
    // It goes round the hole: wider than the fairway piece on both sides.
    const [outline, ground] = [polygonBounds([{ outer: points, holes: [] }]), polygonBounds(piece(mown))];
    expect(outline.minX).toBeLessThan(ground.minX - 1);
    expect(outline.maxX).toBeGreaterThan(ground.maxX + 1);

    // The trees stand outside it: beside the hole, none between the fairway and the scored edge. Without
    // the rough some do.
    const beside = (built: typeof bare) =>
      built.design.engravings.find((engraving) => engraving.id === "trees")!.paths.map((tree) => ringCentroid(tree.slice(0, -1))).filter((centre) => centre.y > ground.minY && centre.y < ground.maxY && centre.x > outline.minX && centre.x < outline.maxX);
    expect(mown.design.engravings.find((engraving) => engraving.id === "trees")!.paths.length).toBeGreaterThan(0);
    expect(beside(bare).length).toBeGreaterThan(0);
    expect(beside(mown)).toEqual([]);
  });

  it("marks the join between tee and fairway to be coloured as rough, and none where the fairway runs from the tee", () => {
    const line = [{ x: 0, y: 0 }, { x: 0, y: 360 }];
    const parts = { par: 4 as const, yards: 400, tees: [box(0, 0, 6)], greens: [box(0, 360, 10)] };
    const carried = build(hole(line, { ...parts, fairways: [box(0, 250, 16, 90)] }));
    const piece = carried.plan.pieces.filter((candidate) => candidate.id.startsWith("hole"));
    // Still one piece: the join is wood, as before.
    expect(piece).toHaveLength(1);
    const of = (id: string) => piece[0]!.paints.filter((paint) => paint.id === id).flatMap((paint) => paint.polygons);
    expect(piece[0]!.paints.find((paint) => paint.id === "carry")!.material).toBe("rough");
    // It lies between the tee and the fairway, on the piece, clear of the tee by the fairway left showing round it.
    const [carry, tee, green] = [polygonBounds(of("carry")), polygonBounds(of("tee")), polygonBounds(of("green"))];
    expect(carry.maxY).toBeLessThan(tee.minY - 1);
    expect(carry.minY).toBeGreaterThan(green.maxY + 10);
    expect(polygonArea(clipPolygons(of("carry"), piece[0]!.polygons, "difference"))).toBeLessThan(1e-6);
    expect(polygonArea(clipPolygons(offsetPolygons(of("carry"), 1), of("tee"), "intersection"))).toBe(0);
    // 160 m of a 360 m hole is carry: a strip 4 mm wide and well over a centimetre long.
    expect(polygonArea(of("carry"))).toBeGreaterThan(40);

    // A fairway that starts at the tee and ends at the green leaves nothing to carry.
    const joined = build(hole(line, { ...parts, fairways: [box(0, 180, 16, 180)] }));
    expect(joined.design.regions.some((region) => region.id === "carry")).toBe(false);
    expect(joined.plan.warnings).toEqual([]);
  });

  it("stands the trees in the woods the map has, and leaves open ground open", () => {
    const line = [{ x: 0, y: 0 }, { x: 0, y: 360 }];
    const parts = { par: 4 as const, yards: 400, tees: [box(0, 0, 6)], fairways: [box(0, 190, 16, 120)], greens: [box(0, 360, 10)] };
    const paths = (built: ReturnType<typeof build>) => built.design.engravings.find((engraving) => engraving.id === "trees")?.paths ?? [];

    // Not mapped: invented, on both sides.
    const invented = paths(build(hole(line, parts))).map((tree) => ringCentroid(tree.slice(0, -1)).x);
    expect(invented.some((x) => x < 0) && invented.some((x) => x > 0)).toBe(true);
    // A wood along the right of the hole only: every tree is on that side.
    const wooded = paths(build(hole(line, { ...parts, woods: [box(150, 180, 100, 300)], trees: [] }))).map((tree) => ringCentroid(tree.slice(0, -1)).x);
    expect(wooded.length).toBeGreaterThan(3);
    expect(wooded.every((x) => x > 0)).toBe(true);
    // Mapped, and none near: no trees, and no empty engraving.
    const open = build(hole(line, { ...parts, woods: [], trees: [] }));
    expect(open.design.engravings.some((engraving) => engraving.id === "trees")).toBe(false);
    expect(open.plan.warnings).toEqual([]);
    // A single mapped tree stands where it is mapped: left of the hole, level with its middle.
    const [single] = paths(build(hole(line, { ...parts, woods: [], trees: [{ x: -120, y: 180 }] })));
    const fairway = polygonBounds(build(hole(line, parts)).design.regions.find((region) => region.id === "hole")!.polygons);
    const at = ringCentroid(single!.slice(0, -1));
    expect(at.x).toBeLessThan(fairway.minX - 5);
    expect(at.y).toBeGreaterThan(fairway.minY);
    expect(at.y).toBeLessThan(fairway.maxY);
  });

  it("scores a cart path on the back plate in dashes, and keeps the trees off it", () => {
    const line = [{ x: 0, y: 0 }, { x: 0, y: 360 }];
    const parts = { par: 4 as const, yards: 400, tees: [box(0, 0, 6)], fairways: [box(0, 190, 16, 120)], greens: [box(0, 360, 10)] };
    const built = build(hole(line, { ...parts, paths: [[{ x: 60, y: -20 }, { x: 60, y: 380 }]] }));
    const drawn = built.design.engravings.find((engraving) => engraving.id === "paths")!;
    expect(drawn).toMatchObject({ layer: "back", kind: "line" });
    // Many short strokes in one straight line, none longer than a dash.
    expect(drawn.paths.length).toBeGreaterThan(10);
    const xs = drawn.paths.flat().map((point) => point.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.01);
    for (const dash of drawn.paths) expect(Math.hypot(dash.at(-1)!.x - dash[0]!.x, dash.at(-1)!.y - dash[0]!.y)).toBeLessThan(1.31);
    for (const tree of built.design.engravings.find((engraving) => engraving.id === "trees")!.paths) expect(Math.abs(ringCentroid(tree.slice(0, -1)).x - xs[0]!)).toBeGreaterThan(1.3);
    expect(build(hole(line, parts)).design.engravings.some((engraving) => engraving.id === "paths")).toBe(false);
  });
});
