import { describe, expect, it } from "vitest";
import { clipPolygons } from "../geometry/clip.ts";
import { pointInPolygons, polygonArea, polygonBounds, rectangle, solid } from "../geometry/shapes.ts";
import type { DesignRegion, OrnamentDesign } from "../module/contract.ts";
import { DEFAULT_FRAME, FRAME_SHAPES, type FrameConfigV1 } from "../project/config.ts";
import { buildFrame, frameContext } from "./frame.ts";
import { planOrnament } from "./stack.ts";

const disc: FrameConfigV1 = { ...DEFAULT_FRAME, shape: "disc", sizeMm: 90 };
const region = (id: string, layer: DesignRegion["layer"], attach: DesignRegion["attach"], outer: ReturnType<typeof rectangle>): DesignRegion => ({ id, name: id, layer, attach, material: id, polygons: [solid(outer)] });

describe("the arch", () => {
  it("is a tablet as tall as the size given, narrower than tall, with a flat foot and the hanger on top", () => {
    const frame = buildFrame({ ...DEFAULT_FRAME, shape: "arch", sizeMm: 90 });
    const body = polygonBounds(frame.body);
    expect(body.maxY - body.minY).toBeCloseTo(90, 1);
    expect(body.maxX - body.minX).toBeCloseTo(0.68 * 90, 1);
    expect(body.minX + body.maxX).toBeCloseTo(0, 6);
    // Flat across most of the foot, round at the top.
    expect(pointInPolygons({ x: 22, y: body.maxY - 0.2 }, frame.body)).toBe(true);
    expect(pointInPolygons({ x: 22, y: body.minY + 2 }, frame.body)).toBe(false);
    expect(frame.silhouette).toHaveLength(1);
    expect(frame.silhouette[0]!.holes).toHaveLength(1);
    expect(frame.ring).toHaveLength(1);
    expect(frameContext(frame).artwork.heightMm).toBeGreaterThan(frameContext(frame).artwork.widthMm);
  });

  it("is the newest shape, and not the default", () => {
    expect(FRAME_SHAPES.at(-1)).toBe("arch");
    expect(DEFAULT_FRAME.shape).toBe("disc");
  });
});

describe("planOrnament stacked as plates", () => {
  const design: OrnamentDesign = {
    stack: "plates",
    plates: { accent: "rough", back: "water" },
    regions: [
      // The top plate is opened down the middle; a pond is cut through the plate under it; a bunker is set into that plate.
      region("opening", "accent", "open", rectangle(-8, -30, 8, 12)),
      region("pond", "frame", "open", rectangle(-6, -10, 2, 2)),
      region("bunker", "frame", "glue", rectangle(-5, -26, 1, -20)),
      region("green", "accent", "glue", rectangle(-5, 4, 3, 11)),
    ],
    engravings: [{ id: "depth", layer: "back", kind: "line", paths: [[{ x: -5, y: -4 }, { x: 1, y: -4 }]] }],
    texts: [{ id: "name", layer: "accent", role: "title", text: "Hole 7", at: { x: 0, y: 28, sizeMm: 8 } }],
  };
  const plan = planOrnament(design, disc);
  const piece = (id: string) => plan.pieces.find((candidate) => candidate.id === id)!;
  const inside = (point: { x: number; y: number }, id: string) => pointInPolygons(point, piece(id).polygons);

  it("cuts a plate of the whole body for each layer, in the order they are assembled", () => {
    expect(plan.warnings).toEqual([]);
    expect(plan.pieces.map((candidate) => `${candidate.id}:${candidate.layer}:${candidate.kind}:${candidate.material}`)).toEqual(["back:back:plate:water", "frame:frame:plate:frame", "bunker:frame:loose:bunker", "top:accent:plate:rough", "green:accent:loose:green"]);
    expect(piece("back").polygons).toEqual(plan.frame.silhouette);
    for (const id of ["frame", "top"]) {
      expect(piece(id).polygons).toHaveLength(1);
      // The same outline, hanger and all, with the ring whole.
      expect(polygonArea(clipPolygons(piece(id).polygons, plan.frame.silhouette, "difference"))).toBeLessThan(0.1);
      expect(polygonArea(clipPolygons(plan.frame.ring, piece(id).polygons, "difference"))).toBeLessThan(0.1);
    }
  });

  it("opens the top plate so the plate under it shows, and that plate so the back shows", () => {
    // In the opening, beside the pond: fairway plate, no top plate.
    expect(inside({ x: 5, y: -15 }, "top")).toBe(false);
    expect(inside({ x: 5, y: -15 }, "frame")).toBe(true);
    // In the pond: neither, so the back plate is what is seen.
    expect(inside({ x: -2, y: -4 }, "top")).toBe(false);
    expect(inside({ x: -2, y: -4 }, "frame")).toBe(false);
    // Outside the opening, both plates are whole.
    expect(inside({ x: 25, y: 0 }, "top")).toBe(true);
    expect(inside({ x: 25, y: 0 }, "frame")).toBe(true);
  });

  it("sets an inlay into the middle plate and a raised piece into the opening", () => {
    expect(inside({ x: -2, y: -23 }, "frame")).toBe(false);
    expect(inside({ x: -2, y: -23 }, "bunker")).toBe(true);
    expect(inside({ x: -1, y: 8 }, "green")).toBe(true);
    expect(inside({ x: -1, y: 8 }, "frame")).toBe(true);
    // Each is scored where it is glued: the bunker on the back plate, the green on the middle plate.
    expect(piece("back").scores.length).toBeGreaterThanOrEqual(2);
    expect(piece("frame").scores.length).toBeGreaterThan(0);
  });

  it("never lets an opening cut into the ring", () => {
    const greedy = planOrnament({ ...design, regions: [region("opening", "accent", "open", rectangle(-100, -100, 100, 100))] }, disc);
    const top = greedy.pieces.find((candidate) => candidate.id === "top")!;
    expect(top.polygons).toHaveLength(1);
    expect(polygonArea(top.polygons) / polygonArea(greedy.frame.ring)).toBeCloseTo(1, 2);
  });

  it("engraves a caption on the top plate, where the module put it", () => {
    expect(piece("top").texts).toEqual([expect.objectContaining({ id: "name", text: "Hole 7", x: 0, y: 28, sizeMm: 8, clipped: 0 })]);
    const ink = polygonBounds(piece("top").fills);
    expect((ink.minX + ink.maxX) / 2).toBeCloseTo(0, 0);
    expect(ink.maxY).toBeLessThanOrEqual(28.3);
    expect(ink.minY).toBeGreaterThan(20);
    expect(piece("back").fills).toEqual([]);
    expect(piece("frame").fills).toEqual([]);
  });

  it("shrinks a caption that is too long for the material at its place", () => {
    const long = planOrnament({ ...design, texts: [{ ...design.texts[0]!, text: "Royal and Ancient Golf Club of St Andrews" }] }, disc);
    const placed = long.pieces.find((candidate) => candidate.id === "top")!.texts[0]!;
    expect(placed.sizeMm).toBeLessThan(8);
    expect(long.warnings).toEqual([]);
  });

  it("puts a caption on the pieces of the region it names", () => {
    const named = planOrnament({ ...design, texts: [{ id: "pin", layer: "frame", role: "badge", text: "7", on: "green", at: { x: -1, y: 9.5, sizeMm: 5 } }] }, disc);
    expect(named.pieces.find((candidate) => candidate.id === "green")!.texts.map((text) => text.text)).toEqual(["7"]);
    expect(named.pieces.filter((candidate) => candidate.id !== "green").flatMap((candidate) => candidate.texts)).toEqual([]);
    const lost = planOrnament({ ...design, texts: [{ ...design.texts[0]!, on: "nowhere" }] }, disc);
    expect(lost.warnings.map((warning) => warning.code)).toEqual(["text-clipped"]);
    expect(lost.pieces.flatMap((candidate) => candidate.texts)).toEqual([]);
  });

  it("adds a rim plate over everything when the module opens one, and captions it", () => {
    const rimmed = planOrnament({
      ...design,
      plates: { ...design.plates, rim: "red" },
      regions: [...design.regions, region("view", "rim", "open", rectangle(-30, -32, 30, 16))],
      texts: [{ ...design.texts[0]!, layer: "rim" }],
    }, disc);
    expect(rimmed.warnings).toEqual([]);
    expect(rimmed.pieces.map((candidate) => candidate.id)).toEqual(["back", "frame", "bunker", "top", "green", "rim"]);
    const rim = rimmed.pieces.at(-1)!;
    expect(`${rim.layer}:${rim.kind}:${rim.material}`).toBe("rim:plate:red");
    expect(rim.polygons).toHaveLength(1);
    expect(pointInPolygons({ x: 20, y: 0 }, rim.polygons)).toBe(false);
    expect(pointInPolygons({ x: 0, y: 28 }, rim.polygons)).toBe(true);
    expect(rim.texts.map((text) => text.text)).toEqual(["Hole 7"]);
    expect(rimmed.pieces.find((candidate) => candidate.id === "top")!.texts).toEqual([]);
    // Without one, a caption meant for the rim goes on the plate that is on top.
    const bare = planOrnament({ ...design, texts: [{ ...design.texts[0]!, layer: "rim" }] }, disc);
    expect(bare.pieces.some((candidate) => candidate.id === "rim")).toBe(false);
    expect(bare.pieces.find((candidate) => candidate.id === "top")!.texts.map((text) => text.text)).toEqual(["Hole 7"]);
  });

  it("lets what is joined to the rim plate hang over the edge, and glues crown pieces on it", () => {
    const view = region("view", "rim", "open", rectangle(-30, -32, 30, 10));
    const banner = region("banner", "rim", "frame", rectangle(-52, 14, 52, 30));
    const bannered = planOrnament({ ...design, regions: [...design.regions, view, banner, region("letters", "crown", "glue", rectangle(-48, 17, -30, 27)), region("stray", "crown", "glue", rectangle(60, 60, 70, 70))] }, disc);
    // The one warning: a crown piece with no rim under it has nowhere to go.
    expect(bannered.warnings.map((warning) => `${warning.code}:${warning.regionId}`)).toEqual(["empty-region:stray"]);
    expect(bannered.pieces.map((candidate) => `${candidate.id}:${candidate.layer}`).slice(-2)).toEqual(["rim:rim", "letters:crown"]);
    const rim = bannered.pieces.find((candidate) => candidate.id === "rim")!;
    expect(rim.polygons).toHaveLength(1);
    // 52 mm out from the middle of a 90 mm disc: past the edge on both sides.
    expect(polygonBounds(rim.polygons).maxX).toBeCloseTo(52, 1);
    expect(polygonBounds(rim.polygons).minX).toBeCloseTo(-52, 1);
    // No other plate follows it out there.
    for (const id of ["back", "frame", "top"]) expect(polygonBounds(bannered.pieces.find((candidate) => candidate.id === id)!.polygons).maxX).toBeLessThan(45.5);
    // The letters keep all of their shape, off the body's edge included, and are scored on the rim.
    const letters = bannered.pieces.at(-1)!;
    expect(polygonArea(letters.polygons)).toBeGreaterThan(0.97 * 180);
    expect(polygonBounds(letters.polygons).minX).toBeLessThan(-47);
    expect(rim.scores.length).toBeGreaterThan(0);
    // A caption on the rim is kept out from under them.
    const captioned = planOrnament({ ...design, regions: [...design.regions, view, banner, region("letters", "crown", "glue", rectangle(-20, 16, 20, 29))], texts: [{ id: "under", layer: "rim", role: "title", text: "Hole 7", at: { x: 0, y: 26, sizeMm: 8 } }] }, disc);
    expect(captioned.warnings.map((warning) => warning.code)).toEqual(["text-clipped"]);
  });

  it("leaves out a banner that does not touch the rim plate", () => {
    const adrift = planOrnament({ ...design, regions: [...design.regions, region("view", "rim", "open", rectangle(-30, -32, 30, 10)), region("banner", "rim", "frame", rectangle(70, -10, 100, 10))] }, disc);
    expect(adrift.warnings.map((warning) => warning.code)).toEqual(["detached"]);
    expect(polygonBounds(adrift.pieces.find((candidate) => candidate.id === "rim")!.polygons).maxX).toBeLessThan(45.5);
  });

  it("engraves the back plate where water shows it", () => {
    expect(piece("back").scores.some((line) => line.every((point) => Math.abs(point.y + 4) < 1e-6))).toBe(true);
  });

  it("warns about a raised piece with nothing under it", () => {
    const floating = planOrnament({ ...design, regions: [...design.regions, region("lake", "frame", "open", rectangle(-6, 3, 4, 12))] }, disc);
    expect(floating.warnings.map((warning) => `${warning.code}:${warning.regionId}`)).toEqual(["unsupported:green"]);
  });
});

describe("an opening in a design not stacked as plates", () => {
  it("cuts a frame-layer opening through bridged artwork, and ignores the layers it has no plate for", () => {
    const plan = planOrnament({
      regions: [
        region("strip", "frame", "frame", rectangle(-12, -50, 12, 50)),
        region("pond", "frame", "open", rectangle(-5, -5, 5, 5)),
        region("nothing", "accent", "open", rectangle(-5, 10, 5, 20)),
        region("view", "rim", "open", rectangle(-5, 10, 5, 20)),
      ],
      engravings: [],
      texts: [],
    }, disc);
    expect(plan.warnings).toEqual([]);
    expect(plan.pieces.map((candidate) => candidate.id)).toEqual(["back", "frame"]);
    expect(pointInPolygons({ x: 0, y: 0 }, plan.pieces[1]!.polygons)).toBe(false);
    expect(pointInPolygons({ x: 0, y: 15 }, plan.pieces[1]!.polygons)).toBe(true);
  });
});
