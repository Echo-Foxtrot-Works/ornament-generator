import { describe, expect, it } from "vitest";
import { ornamentSvg } from "../export/ornament-svg.ts";
import { CUT, ENGRAVE, ENGRAVE_FILL } from "../export/svg-primitives.ts";
import { clipPolygons, unionPolygons } from "../geometry/clip.ts";
import { circle, polygonArea, polygonBounds, rectangle, solid } from "../geometry/shapes.ts";
import type { DesignRegion, OrnamentDesign } from "../module/contract.ts";
import { DEFAULT_FRAME, FRAME_SHAPES, type FrameConfigV1 } from "../project/config.ts";
import type { Point2D } from "../types.ts";
import { buildFrame, frameContext } from "./frame.ts";
import { planOrnament } from "./stack.ts";

const disc: FrameConfigV1 = { ...DEFAULT_FRAME, shape: "disc", sizeMm: 90 };

const region = (id: string, layer: DesignRegion["layer"], attach: DesignRegion["attach"], outer: Point2D[]): DesignRegion => ({ id, name: id, layer, attach, material: id, polygons: [solid(outer)] });

/**
 * What a module might hand back, with one of everything core has to deal
 * with. On a 90 mm disc the window is a circle of radius 39.6 mm.
 */
const design: OrnamentDesign = {
  regions: [
    // A strip from ring to ring: joins the frame plate.
    region("fairway", "frame", "frame", rectangle(-9, -50, 9, 50)),
    // Bridged artwork that touches nothing: cannot be part of the plate.
    region("island", "frame", "frame", circle({ x: 25, y: 0 }, 4)),
    // An inlay inside the strip: the plate gets a pocket.
    region("green", "frame", "glue", circle({ x: 0, y: -20 }, 6)),
    // An inlay in the open window: sits on the back plate alone.
    region("water", "frame", "glue", circle({ x: -25, y: 5 }, 7)),
    // Too thin to cut.
    region("sliver", "frame", "glue", rectangle(20, 20, 30, 20.8)),
    // An accent on the strip, and one over nothing.
    region("bunker", "accent", "glue", circle({ x: 5, y: 15 }, 3)),
    region("floater", "accent", "glue", circle({ x: 25, y: -20 }, 4)),
  ],
  engravings: [
    { id: "contour", layer: "back", kind: "line", paths: [[{ x: -100, y: 30 }, { x: 100, y: 30 }]] },
    { id: "stripe", layer: "frame", kind: "fill", paths: [rectangle(-9, 20, 9, 30)] },
  ],
  texts: [
    { id: "course", layer: "back", role: "title", text: "Pine & Oak" },
    { id: "number", layer: "frame", role: "badge", text: "7" },
  ],
};

const length = (line: Point2D[]) => line.slice(1).reduce((total, point, index) => total + Math.hypot(point.x - line[index]!.x, point.y - line[index]!.y), 0);

describe("frame", () => {
  it.each(FRAME_SHAPES)("builds a %s with a hanger, a ring and a window", (shape) => {
    const frame = buildFrame({ ...DEFAULT_FRAME, shape, sizeMm: 90 });
    const body = polygonBounds(frame.body);
    expect(body.maxX - body.minX).toBeCloseTo(90, 1);
    expect(body.minX + body.maxX).toBeCloseTo(0, 6);
    expect(body.minY + body.maxY).toBeCloseTo(0, 6);

    // One back plate whose only hole is the hanger's, standing above the body.
    expect(frame.silhouette).toHaveLength(1);
    expect(frame.silhouette[0]?.holes).toHaveLength(1);
    expect(polygonBounds(frame.silhouette).minY).toBeLessThan(body.minY - 2);

    // One ring: the window and the hanger hole are its two holes.
    expect(frame.window).toHaveLength(1);
    expect(frame.ring).toHaveLength(1);
    expect(frame.ring[0]?.holes).toHaveLength(2);
    expect(polygonArea(frame.ring)).toBeCloseTo(polygonArea(frame.silhouette) - polygonArea(frame.window), 3);

    const context = frameContext(frame);
    expect(context.artwork.widthMm).toBeGreaterThan(60);
    expect(context.artwork.widthMm).toBeLessThan(90 - 2 * frame.ringWidthMm + 0.01);
    expect(context.artwork.heightMm).toBeGreaterThan(60);
  });

  it("keeps the ring between 4 and 8 mm wide", () => {
    expect(buildFrame({ ...disc, sizeMm: 50 }).ringWidthMm).toBe(4);
    expect(buildFrame({ ...disc, sizeMm: 90 }).ringWidthMm).toBeCloseTo(5.4, 6);
    expect(buildFrame({ ...disc, sizeMm: 150 }).ringWidthMm).toBe(8);
  });
});

describe("planOrnament", () => {
  const plan = planOrnament(design, disc);
  const piece = (id: string) => plan.pieces.find((candidate) => candidate.id === id)!;

  it("lists pieces in assembly order", () => {
    expect(plan.pieces.map((candidate) => `${candidate.layer}:${candidate.id}`)).toEqual(["back:back", "frame:frame", "frame:green", "frame:water", "accent:bunker", "accent:floater"]);
  });

  it("reports what it left out or cannot hold", () => {
    expect(plan.warnings.map((warning) => `${warning.code}:${warning.regionId ?? ""}`).sort()).toEqual(["detached:", "empty-region:sliver", "unsupported:floater"]);
  });

  it("makes the frame plate one piece, with the strip joined and the inlay pocketed", () => {
    const frame = piece("frame");
    expect(frame.polygons).toHaveLength(1);
    // The strip splits the window in two; add the green's pocket and the hanger hole.
    expect(frame.polygons[0]?.holes).toHaveLength(4);
    const strip = clipPolygons([solid(rectangle(-9, -50, 9, 50))], plan.frame.body, "intersection");
    const expected = polygonArea(unionPolygons(plan.frame.ring, strip)) - polygonArea(piece("green").polygons);
    expect(Math.abs(polygonArea(frame.polygons) - expected)).toBeLessThan(1);
  });

  it("keeps an inlay the size the module drew it", () => {
    expect(polygonArea(piece("green").polygons)).toBeCloseTo(Math.PI * 36, 0);
    expect(polygonArea(piece("water").polygons)).toBeCloseTo(Math.PI * 49, 0);
  });

  it("draws each loose piece's outline on what it is glued to", () => {
    // Back plate: the green and the water, plus the module's own line clipped to the disc.
    const back = piece("back");
    expect(back.scores).toHaveLength(3);
    expect(back.scores.map((line) => Math.round(length(line))).sort((a, b) => a - b)).toEqual([Math.round(2 * Math.PI * 6), Math.round(2 * Math.PI * 7), Math.round(2 * Math.sqrt(45 ** 2 - 30 ** 2))]);
    // Frame plate: the bunker. The floater is over the open window, so nothing to mark.
    expect(piece("frame").scores).toHaveLength(1);
    expect(length(piece("frame").scores[0]!)).toBeCloseTo(2 * Math.PI * 3, 0);
  });

  it("clips engraving to the piece of its layer", () => {
    // The stripe, plus the badge's letter outlines: both are engraved fills on the frame plate.
    const stripe = polygonArea(clipPolygons(piece("frame").fills, [solid(rectangle(-9, 20, 9, 30))], "intersection"));
    expect(stripe).toBeCloseTo(18 * 10, 1);
  });

  it("turns text into letter outlines on the piece of its layer", () => {
    expect(piece("back").texts.map((text) => text.text)).toEqual(["Pine & Oak"]);
    const badge = piece("frame").texts[0]!;
    expect(badge).toMatchObject({ text: "7", x: 0 });
    expect(badge.y).toBeLessThan(0);
    // The "7" is ink above the centre, inside the plate.
    const ink = clipPolygons(piece("frame").fills, [solid(rectangle(-9, -50, 9, 0))], "intersection");
    expect(polygonArea(ink)).toBeGreaterThan(1);
    expect(polygonArea(clipPolygons(ink, piece("frame").polygons, "intersection"))).toBeCloseTo(polygonArea(ink), 6);
  });

  it("shrinks a long caption to fit the material, and keeps a short one at full size", () => {
    const caption = (text: string) => planOrnament({ regions: [], engravings: [], texts: [{ id: "t", layer: "back", role: "title", text }] }, disc).pieces[0]!;
    const short = caption("Elm").texts[0]!;
    const long = caption("The Royal and Ancient Golf Club of St Andrews").texts[0]!;
    expect(long.sizeMm).toBeLessThan(short.sizeMm);
    // On a 90 mm disc the back plate is about 73 mm wide where the title sits.
    expect(long.widthMm).toBeLessThan(73);
    expect(long.widthMm).toBeGreaterThan(55);
    const extent = polygonBounds(caption("The Royal and Ancient Golf Club of St Andrews").fills);
    expect(extent.minX).toBeGreaterThan(-45);
    expect(extent.maxX).toBeLessThan(45);
  });

  it("says which characters the typeface could not draw", () => {
    const plan = planOrnament({ regions: [], engravings: [], texts: [{ id: "t", layer: "back", role: "title", text: "Fuji 富士 Links" }] }, disc);
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toMatchObject({ code: "missing-glyphs" });
    expect(plan.warnings[0]!.message).toContain(`"富", "士"`);
    expect(plan.pieces[0]!.fills.length).toBeGreaterThan(5);
  });

  it("lets the later of two overlapping loose regions keep the overlap", () => {
    const overlapping = planOrnament({ regions: [region("under", "frame", "glue", rectangle(-10, -10, 4, 10)), region("over", "frame", "glue", rectangle(0, -10, 10, 10))], engravings: [], texts: [] }, disc);
    const area = (id: string) => polygonArea(overlapping.pieces.find((candidate) => candidate.id === id)!.polygons);
    // "over" keeps its whole 10 × 20; "under" loses the 4 mm they share. Corners round off a little.
    expect(area("over")).toBeCloseTo(200, -1);
    expect(area("under")).toBeCloseTo(200, -1);
    expect(area("under")).toBeLessThan(14 * 20 - 70);
  });

  it("keeps the ring and hanger when a bridged region that reaches nothing is bigger than the ring", () => {
    // A disc of radius 30 in the middle of a 90 mm ornament: twice the ring's area, touching nothing.
    const floating = planOrnament({ regions: [region("lake", "frame", "frame", circle({ x: 0, y: 0 }, 30))], engravings: [], texts: [] }, disc);
    const frame = floating.pieces.find((candidate) => candidate.id === "frame")!;
    expect(polygonArea(frame.polygons)).toBeCloseTo(polygonArea(floating.frame.ring), 0);
    // Still a ring: the window and the hanger hole.
    expect(frame.polygons[0]?.holes).toHaveLength(2);
    expect(floating.warnings.map((warning) => warning.code)).toEqual(["detached"]);
  });

  it("drops a speck left between two pockets without a warning, and still reports a real part", () => {
    // Two inlays 1.9 mm apart on a strip narrower than they are: the gap between them is a 1.9 x 4 mm
    // island of the strip, cut off above and below. Too small to be a part anyone meant.
    const strip = region("strip", "frame", "frame", rectangle(-2, -50, 2, 50));
    const pockets = [region("a", "frame", "glue", rectangle(-8, -10, 8, -0.95)), region("b", "frame", "glue", rectangle(-8, 0.95, 8, 10))];
    const speck = planOrnament({ regions: [strip, ...pockets], engravings: [], texts: [] }, disc);
    expect(speck.warnings).toEqual([]);
    // The same with the inlays 6 mm apart leaves a 6 x 4 mm island: that one is reported.
    const apart = [region("a", "frame", "glue", rectangle(-8, -10, 8, -3)), region("b", "frame", "glue", rectangle(-8, 3, 8, 10))];
    expect(planOrnament({ regions: [strip, ...apart], engravings: [], texts: [] }, disc).warnings.map((warning) => warning.code)).toEqual(["detached"]);
  });

  it("returns just the two plates for an empty design", () => {
    const empty = planOrnament({ regions: [], engravings: [], texts: [] }, disc);
    expect(empty.pieces.map((candidate) => candidate.id)).toEqual(["back", "frame"]);
    expect(empty.warnings).toEqual([]);
  });
});

describe("ornamentSvg", () => {
  const plan = planOrnament(design, disc);
  const svg = ornamentSvg(plan, { kerfMm: 0.15 });
  const widthOf = (source: string) => Number(/width="([\d.]+)mm"/.exec(source)?.[1]);

  it("writes one named group per piece at physical size", () => {
    expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="`)).toBe(true);
    expect([...svg.matchAll(/<g id="([a-z-]+)" data-name/g)].map((match) => match[1])).toEqual(["back", "frame", "green", "water", "bunker", "floater"]);
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    expect(svg).not.toContain("transform=");
  });

  it("marks intent on every leaf: red cuts, blue scores, blue fills, and no live text", () => {
    const paths = [...svg.matchAll(/<path [^>]*>/g)].map((match) => match[0]);
    expect(paths.filter((path) => path.includes("-cut-")).every((path) => path.includes(`stroke="${CUT}"`) && path.includes(`fill="none"`))).toBe(true);
    expect(paths.filter((path) => path.includes("-score-")).every((path) => path.includes(`stroke="${ENGRAVE}"`))).toBe(true);
    const fills = paths.filter((path) => path.includes("-fill-"));
    // The stripe and every letter of both captions: blue fills with no stroke, which the platform reads as fill engraving.
    expect(fills.length).toBeGreaterThan(5);
    expect(fills.every((path) => path.includes(`fill="${ENGRAVE_FILL}"`) && path.includes(`stroke="none"`))).toBe(true);
    // Only the platform's two colours appear; anything else would be an unassigned "Other vector".
    expect(new Set(svg.match(/#[0-9A-Fa-f]{6}/g))).toEqual(new Set([CUT, ENGRAVE]));
    // No live text: a file must not depend on a font being installed where it is opened.
    expect(svg).not.toContain("<text");
    expect(svg).not.toContain("font-family");
    // Engraving comes before cutting within a piece.
    expect(svg.indexOf(`id="frame-engrave"`)).toBeLessThan(svg.indexOf(`id="frame-cut"`));
  });

  it("widens every piece by the kerf", () => {
    const pieces = plan.pieces.length;
    expect(widthOf(ornamentSvg(plan, { kerfMm: 0.2 })) - widthOf(ornamentSvg(plan, { kerfMm: 0 }))).toBeCloseTo(pieces * 0.2, 2);
  });
});
