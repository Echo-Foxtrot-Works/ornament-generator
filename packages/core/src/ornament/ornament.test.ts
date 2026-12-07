import { describe, expect, it } from "vitest";
import { ornamentSvg, pieceGroup } from "../export/ornament-svg.ts";
import { CUT, ENGRAVE, ENGRAVE_FILL } from "../export/svg-primitives.ts";
import { clipPolygons, unionPolygons } from "../geometry/clip.ts";
import { circle, polygonArea, polygonBounds, rectangle, solid } from "../geometry/shapes.ts";
import type { DesignRegion, OrnamentDesign } from "../module/contract.ts";
import { CLASSIC_SHAPES, DEFAULT_FRAME, type FrameConfigV1 } from "../project/config.ts";
import { outlineText } from "../text/outline.ts";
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
  it.each(CLASSIC_SHAPES)("builds a %s with a hanger, a ring and a window", (shape) => {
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
    // On a 90 mm disc the window is about 63 mm wide where the title sits; the back plate under the ring does not count.
    expect(long.widthMm).toBeLessThan(63);
    expect(long.widthMm).toBeGreaterThan(50);
    const extent = polygonBounds(caption("The Royal and Ancient Golf Club of St Andrews").fills);
    expect(extent.minX).toBeGreaterThan(-45);
    expect(extent.maxX).toBeLessThan(45);
  });

  it("keeps a caption on the back plate inside the window, where the frame does not cover it", () => {
    const text = "The Royal and Ancient Golf Club of St Andrews";
    const plan = planOrnament({ regions: [], engravings: [], texts: [{ id: "t", layer: "back", role: "title", text }] }, disc);
    const back = plan.pieces[0]!;
    const ink = polygonArea(back.fills);
    // Nothing is engraved under the ring, and nothing had to be cut off to manage that: the line was fitted to the window.
    expect(polygonArea(clipPolygons(back.fills, plan.frame.window, "intersection"))).toBeCloseTo(ink, 6);
    expect(ink).toBeGreaterThan(0.97 * polygonArea(outlineText(text, back.texts[0]!.sizeMm, 0, back.texts[0]!.y)));
    expect(back.texts[0]!.clipped).toBeLessThan(0.03);
    expect(plan.warnings).toEqual([]);
  });

  it("reports a caption that has no material to sit on, instead of engraving the scraps in silence", () => {
    // A bare ring: at the caption's height the middle of the frame plate is the open window.
    const bare = planOrnament({ regions: [], engravings: [], texts: [{ id: "t", layer: "frame", role: "caption", text: "Hole 7 · Par 4 · 385 yds" }] }, disc);
    expect(bare.warnings).toHaveLength(1);
    expect(bare.warnings[0]).toMatchObject({ code: "text-clipped", values: { text: "Hole 7 · Par 4 · 385 yds" } });
    // The record is of what is on the piece: every listed line says how much of it is missing.
    const frame = bare.pieces[1]!;
    for (const placed of frame.texts) expect(placed.clipped).toBeGreaterThan(0.03);
    if (!frame.fills.length) expect(frame.texts).toEqual([]);

    // The same caption on a band across the window has its place, and nothing to report.
    const band = planOrnament({ regions: [region("band", "frame", "frame", rectangle(-50, 26, 50, 50))], engravings: [], texts: [{ id: "t", layer: "frame", role: "caption", text: "Hole 7 · Par 4 · 385 yds" }] }, disc);
    expect(band.warnings).toEqual([]);
    expect(band.pieces[1]!.texts[0]).toMatchObject({ text: "Hole 7 · Par 4 · 385 yds", clipped: 0 });
  });

  it("shrinks a caption that the edge would cut, and says so only when shrinking was not enough", () => {
    // A band 5 mm tall where the title is 6.7 mm tall: at full size the tops of the letters would be lost.
    const low = (top: number) => planOrnament({ regions: [region("band", "frame", "frame", rectangle(-50, top, 50, 27))], engravings: [], texts: [{ id: "t", layer: "frame", role: "title", text: "Pine Hollow" }] }, disc);
    const full = low(10).pieces[1]!.texts[0]!;
    const squeezed = low(23.5);
    expect(squeezed.pieces[1]!.texts[0]!.sizeMm).toBeLessThan(full.sizeMm);
    expect(squeezed.pieces[1]!.texts[0]!.clipped).toBeLessThanOrEqual(0.03);
    expect(squeezed.warnings).toEqual([]);
  });

  it("fills a hole too small to cut, and keeps one that is not", () => {
    const holed = (radius: number) => planOrnament({ regions: [{ ...region("green", "accent", "glue", circle({ x: 0, y: 0 }, 8)), polygons: [{ outer: circle({ x: 0, y: 0 }, 8), holes: [circle({ x: 2, y: 0 }, radius, 24)] }] }, region("fairway", "frame", "frame", rectangle(-12, -50, 12, 50))], engravings: [], texts: [] }, disc);
    const pinhole = holed(0.1).pieces.find((candidate) => candidate.id === "green")!;
    expect(pinhole.polygons).toHaveLength(1);
    expect(pinhole.polygons[0]!.holes).toEqual([]);
    expect(polygonArea(pinhole.polygons)).toBeCloseTo(Math.PI * 64, 0);
    // One cut path, the outline: no speck of a path where the hole was.
    expect(pieceGroup(pinhole, 0.15, 0, 0).match(/-cut-/g)).toHaveLength(1);

    const cup = holed(2).pieces.find((candidate) => candidate.id === "green")!;
    expect(cup.polygons[0]!.holes).toHaveLength(1);
    expect(polygonArea(cup.polygons)).toBeCloseTo(Math.PI * 60, 0);
  });

  it("reads the paths of one fill engraving together, so a path inside another is a hole however it winds", () => {
    const lake = rectangle(-8, -8, 8, 8);
    const isle = rectangle(-3, -3, 3, 3);
    for (const paths of [[lake, isle], [lake, [...isle].reverse()], [[...lake].reverse(), isle]]) {
      const plan = planOrnament({ regions: [], engravings: [{ id: "lake", layer: "back", kind: "fill", paths }], texts: [] }, disc);
      expect(polygonArea(plan.pieces[0]!.fills)).toBeCloseTo(256 - 36, 6);
      expect(plan.pieces[0]!.fills[0]!.holes).toHaveLength(1);
    }
    // Paths apart from each other are each filled, as before.
    const apart = planOrnament({ regions: [], engravings: [{ id: "two", layer: "back", kind: "fill", paths: [rectangle(-10, 0, -5, 5), rectangle(5, 0, 10, 5)] }], texts: [] }, disc);
    expect(polygonArea(apart.pieces[0]!.fills)).toBeCloseTo(50, 6);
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

  it("trims a glued piece to the body, unless it is one made to overhang", () => {
    const wide = region("banner", "accent", "glue", rectangle(-60, 20, 60, 32));
    const band = region("band", "frame", "frame", rectangle(-50, 14, 50, 50));
    const trimmed = planOrnament({ regions: [band, wide], engravings: [], texts: [] }, disc).pieces.find((candidate) => candidate.id === "banner")!;
    expect(polygonBounds(trimmed.polygons).maxX).toBeLessThan(45.1);
    const free = planOrnament({ regions: [band, { ...wide, overhang: true }], engravings: [{ id: "ground", layer: "accent", kind: "fill", paths: [rectangle(-70, 0, 70, 50)] }], texts: [] }, disc);
    const banner = free.pieces.find((candidate) => candidate.id === "banner")!;
    expect(free.warnings).toEqual([]);
    expect(polygonBounds(banner.polygons).maxX).toBeCloseTo(60, 1);
    expect(polygonBounds(banner.polygons).minX).toBeCloseTo(-60, 1);
    // Engraving on it reaches as far as it does, and it is scored on the plate only where there is plate.
    expect(polygonArea(banner.fills)).toBeCloseTo(polygonArea(banner.polygons), 1);
    expect(free.pieces[1]!.scores.flat().every((point) => Math.hypot(point.x, point.y) < 45.1)).toBe(true);
    // With nothing under most of it, it is still cut, and the plan says so.
    const adrift = planOrnament({ regions: [{ ...wide, overhang: true }], engravings: [], texts: [] }, disc);
    expect(adrift.warnings.map((warning) => `${warning.code}:${warning.regionId}`)).toEqual(["unsupported:banner"]);
  });

  it("does not mark a sliver of an area to colour on the piece it only brushes", () => {
    const plan = planOrnament({
      regions: [
        region("fairway", "frame", "glue", rectangle(-10, -30, 10, 20)),
        region("tee", "frame", "glue", rectangle(10.5, -30, 20, 20)),
        // All of it on the fairway piece but a strip two thousandths of a millimetre wide, which laps onto the tee piece.
        region("pond", "frame", "paint", rectangle(0, -10, 10.502, 0)),
      ],
      engravings: [],
      texts: [],
    }, disc);
    const [fairway, tee] = [plan.pieces.find((candidate) => candidate.id === "fairway")!, plan.pieces.find((candidate) => candidate.id === "tee")!];
    expect(fairway.paints.map((paint) => paint.id)).toEqual(["pond"]);
    expect(tee.paints).toEqual([]);
    expect(tee.scores).toEqual([]);
    expect(plan.warnings).toEqual([]);
  });

  it("marks an area to colour by hand on the pieces of its layer, scored round, and cuts nothing for it", () => {
    const plan = planOrnament({
      regions: [
        region("fairway", "frame", "glue", rectangle(-10, -30, 10, 20)),
        // Half on the fairway piece, half off it, where there is nothing of its layer.
        region("pond", "frame", "paint", rectangle(0, -10, 20, 0)),
        region("nowhere", "accent", "paint", rectangle(0, -10, 20, 0)),
      ],
      engravings: [],
      texts: [],
    }, disc);
    expect(plan.pieces.map((candidate) => candidate.id)).toEqual(["back", "frame", "fairway"]);
    const fairway = plan.pieces[2]!;
    expect(fairway.paints).toEqual([{ id: "pond", material: "pond", polygons: [expect.anything()], name: "pond" }]);
    expect(polygonArea(fairway.paints[0]!.polygons)).toBeCloseTo(100, 3);
    expect(fairway.scores).toHaveLength(1);
    expect(length(fairway.scores[0]!)).toBeCloseTo(40, 3);
    // The piece itself is whole: no pocket, no hole.
    expect(polygonArea(fairway.polygons)).toBeGreaterThan(0.99 * 1000);
    expect(plan.pieces.slice(0, 2).flatMap((candidate) => candidate.paints)).toEqual([]);
    expect(plan.warnings.map((warning) => `${warning.code}:${warning.regionId}`)).toEqual(["empty-region:nowhere"]);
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
  });

  it("puts every shape straight into its piece's group, with no group per operation", () => {
    // Atomm: "Prefer processing elements directly inside the part group."
    expect(svg).toMatch(/^<svg [^>]*>(?:<g id="[a-z0-9-]+" data-name="[^"]*" data-layer="[a-z]+" data-material="[^"]*">(?:<path [^>]*\/>)+<\/g>)+<\/svg>$/);
    expect(svg.match(/<g /g)).toHaveLength(plan.pieces.length);
    expect(svg).not.toMatch(/id="[a-z0-9-]*-(?:engrave|cut)"/);
  });

  it("orders the work within a piece: engraving, then holes, then the outer edge", () => {
    const frame = /<g id="frame".*?<\/g>/.exec(svg)![0];
    const kinds = [...frame.matchAll(/<path id="frame-(fill|score|cut)-(\d+)(?:-(\d+))?"/g)].map((match) => (match[1] === "cut" ? `cut-${match[3] === "1" ? "outer" : "hole"}` : "engrave"));
    // The frame plate: a stripe, a badge and a placement outline to engrave, four holes, and one outer edge, cut last.
    expect(kinds.filter((kind) => kind === "cut-hole")).toHaveLength(4);
    expect(kinds.at(-1)).toBe("cut-outer");
    expect(kinds.lastIndexOf("engrave")).toBeLessThan(kinds.indexOf("cut-hole"));
    expect(kinds.filter((kind) => kind === "cut-outer")).toHaveLength(1);
  });

  it("cuts an outline that lies inside another's hole before that hole", () => {
    // A washer with a coin in its hole: the coin is on the offcut, so it goes first. Each circle is written as arcs of its radius.
    const nested = { ...plan.pieces[0]!, id: "nest", scores: [], fills: [], texts: [], polygons: [{ outer: circle({ x: 0, y: 0 }, 20), holes: [circle({ x: 0, y: 0 }, 10)] }, solid(circle({ x: 0, y: 0 }, 5))] };
    const radii = [...pieceGroup(nested, 0, 0, 0).matchAll(/ d="([^"]+)"/g)].map((match) => Math.round(Math.max(...[...match[1]!.matchAll(/A(-?[\d.]+) /g)].map((arc) => Number(arc[1])))));
    expect(radii).toEqual([5, 10, 20]);
  });

  it("keeps ids unique when two pieces are named alike", () => {
    const twins = planOrnament({ regions: [region("Sand", "frame", "glue", circle({ x: -15, y: 0 }, 5)), region("sand", "frame", "glue", circle({ x: 15, y: 0 }, 5))], engravings: [], texts: [] }, disc);
    const all = [...ornamentSvg(twins, { kerfMm: 0.15 }).matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toContain("sand");
    expect(all).toContain("sand-2");
  });

  it("widens every piece by the kerf", () => {
    const pieces = plan.pieces.length;
    expect(widthOf(ornamentSvg(plan, { kerfMm: 0.2 })) - widthOf(ornamentSvg(plan, { kerfMm: 0 }))).toBeCloseTo(pieces * 0.2, 2);
  });
});
