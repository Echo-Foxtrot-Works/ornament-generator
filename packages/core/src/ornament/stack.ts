import { clipLines, clipPolygons, evenOddPolygons, offsetPolygons, unionPolygons } from "../geometry/clip.ts";
import { polygonArea, simplifyPolygons } from "../geometry/shapes.ts";
import type { DesignRegion, DesignText, LayerRole, OrnamentDesign } from "../module/contract.ts";
import type { FrameConfigV1 } from "../project/config.ts";
import type { Point2D, Polygon } from "../types.ts";
import { missingCharacters, outlineText, textWidth } from "../text/outline.ts";
import { buildFrame, MIN_FEATURE_MM, type FrameGeometry } from "./frame.ts";

/** A detached part of the frame layer smaller than this, a square two minimum features across, is dropped without comment. */
const SPECK_MM2 = (2 * MIN_FEATURE_MM) ** 2;
/** How far an edge a module drew may be moved to give it fewer points: well under the width of a cut. */
const POINT_TOLERANCE_MM = 0.02;
/** An area to colour smaller than this on a piece, in square millimetres, is not marked on it: no pen has a tip that fine. */
const PAINT_MIN_MM2 = 0.05;
/** An accent piece needs at least this share of its area resting on the layer below. */
const MIN_SUPPORT = 0.5;

/**
 * Where a line of text went. The letters themselves are in the piece's
 * `fills`, as outlines; this is the record of what they say.
 */
export interface PlacedText {
  id: string;
  role: DesignText["role"];
  text: string;
  /** Centre of the baseline. */
  x: number;
  y: number;
  /** The font's em, after fitting. */
  sizeMm: number;
  /** The width of the whole line at that size, whether or not all of it found material. */
  widthMm: number;
  /**
   * The share of the letters' area that found no material and was not
   * engraved, 0 to 1. Above a few percent the plan also carries a
   * `text-clipped` warning. A line that lost everything is not listed at all.
   */
  clipped: number;
}

/** One physical piece to cut, in ornament space (where it sits when assembled). */
export interface PlanPiece {
  id: string;
  name: string;
  layer: LayerRole;
  /** `plate`: the back or frame plate. `loose`: a piece glued on during assembly. */
  kind: "plate" | "loose";
  material: string;
  polygons: Polygon[];
  /** Polylines to score: artwork lines and the placement outlines of pieces glued on top. */
  scores: Point2D[][];
  /** Areas to raster-engrave: the module's own, and every caption as letter outlines. */
  fills: Polygon[];
  /** What the captions among `fills` say. */
  texts: PlacedText[];
  /**
   * Areas of this piece to colour by hand, each with the palette key of its
   * colour. Their outlines are among `scores`; nothing here is cut or engraved.
   */
  paints: { id: string; material: string; polygons: Polygon[]; /** What the area is called, in English, where the module named it. */ name?: string }[];
}

export interface PlanWarning {
  code: "empty-region" | "detached" | "unsupported" | "missing-glyphs" | "text-clipped";
  regionId?: string;
  /** In English. */
  message: string;
  /** What the message was built from, for showing it in another language. */
  values: Record<string, string | number>;
}

export interface OrnamentPlan {
  frame: FrameGeometry;
  /** Back plate, frame plate, inlays, then accents: the order they are assembled in. */
  pieces: PlanPiece[];
  warnings: PlanWarning[];
}

/**
 * A hole is tested a little under the minimum feature. An inlay that only just
 * survived the same test as material must keep its pocket, and the two are
 * measured on outlines whose round joins are chords, up to 0.02 mm inside the arc.
 */
const HOLE_SLACK_MM = 0.05;
/** A hole with less area than this, in square millimetres, is an artefact of the arithmetic. */
const DEGENERATE_MM2 = 1e-3;

/**
 * Removes anything narrower than the minimum feature.
 *
 * Material: shrink until it vanishes, then grow back (an opening).
 *
 * Holes: one that vanishes under the same shrinking is filled in. That covers
 * a pinhole and a closed hairline slit. Left alone, a 0.2 mm hole survives to
 * the export, where kerf compensation shrinks it to a cut path a few
 * hundredths of a millimetre across: a burn mark, not a hole. Holes go first,
 * because the opening would turn one near an edge into a notch in that edge.
 *
 * Holes are judged one at a time rather than by growing the material until
 * narrow gaps close and shrinking it back (a closing). A closing also fills
 * every sharp inside corner, among them the notch where the hanger loop meets
 * the body, and so changes shapes that have nothing wrong with them. The cost
 * is that a narrow slit open to the edge, or a narrow neck of a hole that is
 * wide elsewhere, stays as drawn.
 */
function withoutSlivers(polygons: Polygon[]): Polygon[] {
  const half = MIN_FEATURE_MM / 2;
  const wide = (hole: Point2D[]) => offsetPolygons([{ outer: hole, holes: [] }], -(half - HOLE_SLACK_MM), "round").length > 0;
  const solid = polygons.map((polygon) => (polygon.holes.every(wide) ? polygon : { outer: polygon.outer, holes: polygon.holes.filter(wide) }));
  const opened = offsetPolygons(offsetPolygons(solid, -half, "round"), half, "round");
  // Where a long outline nearly touches itself the two offsets can leave a hole of three points and no
  // area: not a hole anyone drew, and in the export a cut path that burns a dot. It goes.
  const real = (hole: Point2D[]) => polygonArea([{ outer: hole, holes: [] }]) > DEGENERATE_MM2;
  return opened.map((polygon) => (polygon.holes.every(real) ? polygon : { outer: polygon.outer, holes: polygon.holes.filter(real) }));
}

const outlines = (polygons: readonly Polygon[]): Point2D[][] => polygons.flatMap((polygon) => [polygon.outer, ...polygon.holes]).map((ring) => [...ring, ring[0]!]);

/** Where each text role sits, as fractions of the artwork box. */
const TEXT_LAYOUT: Record<DesignText["role"], { y: number; size: number }> = {
  badge: { y: -0.34, size: 0.11 },
  title: { y: 0.33, size: 0.085 },
  caption: { y: 0.42, size: 0.055 },
};

/** How much of the material's width at a caption's height the caption may fill. */
const TEXT_FILL = 0.9;
/** The share of its letters' area a caption may lose to the edge of the material before it is shrunk, and failing that reported. */
const TEXT_LOSS = 0.03;
/** A caption that loses more is tried smaller, by this factor at a time, this many times: down to about 0.43 of its size. */
const TEXT_SHRINK = 0.9;
const TEXT_SHRINK_STEPS = 8;

/**
 * The width of material either side of `x` at height `y`: what a line centred there may
 * span. Undefined when there is no material there to measure.
 */
function widthAt(x: number, y: number, polygons: Polygon[]): number | undefined {
  const across = clipLines([[{ x: x - 1000, y }, { x: x + 1000, y }]], polygons).find((line) => Math.min(line[0]!.x, line.at(-1)!.x) <= x && Math.max(line[0]!.x, line.at(-1)!.x) >= x);
  if (!across) return undefined;
  return 2 * Math.min(x - Math.min(across[0]!.x, across.at(-1)!.x), Math.max(across[0]!.x, across.at(-1)!.x) - x);
}

export function planOrnament(design: OrnamentDesign, config: FrameConfigV1): OrnamentPlan {
  const frame = buildFrame(config);
  // Stacked as plates, every layer is the whole body, cut into from the top. Otherwise the frame layer is the ring and what is bridged to it.
  const plates = design.stack === "plates";
  const warnings: PlanWarning[] = [];

  /** A region clipped to where it may go, minus slivers. Reports a region that leaves nothing. */
  const fitted = (region: DesignRegion, bound: Polygon[]): Polygon[] => {
    // Thinned first: a module's shape is often the sum of many offsets, with a thousand points where a hundred would cut the same.
    const drawn = simplifyPolygons(region.polygons, POINT_TOLERANCE_MM);
    // A piece meant to overhang is taken as drawn; anything else is trimmed to where its layer may go.
    const kept = withoutSlivers(region.overhang ? unionPolygons(drawn) : clipPolygons(drawn, bound, "intersection"));
    if (!kept.length) warnings.push({ code: "empty-region", regionId: region.id, message: `"${region.name}" is outside the ornament or too thin to cut, so it was left out.`, values: { name: region.name } });
    return kept;
  };

  /** The pieces each loose region was cut into, for a caption that names its region. */
  const piecesOf = new Map<string, PlanPiece[]>();

  /** Loose regions of one layer as pieces. Where they overlap, the later region keeps the area. */
  const loosePieces = (regions: DesignRegion[], layer: "frame" | "accent" | "crown", bound: Polygon[]): PlanPiece[] => {
    let claimed: Polygon[] = [];
    const pieces: PlanPiece[] = [];
    const cut = new Map<string, PlanPiece[]>();
    for (const region of [...regions].reverse()) {
      const visible = withoutSlivers(clipPolygons(fitted(region, bound), claimed, "difference"));
      claimed = unionPolygons(claimed, visible);
      const made = visible.map((polygon, index): PlanPiece => ({
        id: visible.length > 1 ? `${region.id}-${index + 1}` : region.id,
        name: visible.length > 1 ? `${region.name} ${index + 1}` : region.name,
        layer,
        kind: "loose",
        material: region.material,
        polygons: [polygon],
        scores: [],
        fills: [],
        texts: [],
        paints: [],
      }));
      pieces.unshift(...made);
      cut.set(region.id, made);
    }
    for (const [id, made] of cut) piecesOf.set(id, made);
    return pieces;
  };

  const frameRegions = design.regions.filter((region) => region.layer === "frame");
  const accentRegions = design.regions.filter((region) => region.layer === "accent");
  const bridged = frameRegions.filter((region) => region.attach === "frame");
  const inlays = loosePieces(frameRegions.filter((region) => region.attach === "glue"), "frame", frame.window);
  /** The holes a layer's `open` regions make in its plate. */
  const openings = (regions: DesignRegion[]) => unionPolygons(...regions.filter((region) => region.attach === "open").map((region) => fitted(region, frame.window)));

  // The plate is the part that carries the ring, and with it the hanger: not simply the largest part.
  // A bridged region that reaches nothing can be bigger than the ring and must still be the one left out.
  const onRing = (island: Polygon) => polygonArea(clipPolygons([island], frame.ring, "intersection"));
  /** A plate with its holes cut: the part on the ring, and a warning for any other part worth mentioning. */
  const cutPlate = (whole: Polygon[], holes: Polygon[], layerName: string): Polygon[] => {
    const islands = withoutSlivers(clipPolygons(whole, holes, "difference")).sort((left, right) => onRing(right) - onRing(left));
    // Left out, and worth telling the module's author about, unless it is a speck: where pockets nearly
    // touch, the rounding of the minimum-feature rule can leave a crumb between them that nobody drew.
    const detached = islands.slice(1).filter((island) => polygonArea([island]) >= SPECK_MM2);
    if (detached.length) {
      warnings.push({ code: "detached", message: `${detached.length} part(s) of the ${layerName} layer do not reach the ring and were left out. Bridge them to the ring or make them glued pieces.`, values: { count: detached.length } });
    }
    return islands.slice(0, 1);
  };

  // The frame plate. Normally the ring plus bridged artwork; stacked as plates, the whole body.
  // Either way with a pocket for every inlay, and a hole for every opening.
  const pockets = unionPolygons(...inlays.map((piece) => piece.polygons));
  const joined = plates ? frame.silhouette : unionPolygons(frame.ring, ...bridged.map((region) => fitted(region, frame.body)));
  const framePlate = cutPlate(joined, unionPolygons(pockets, openings(frameRegions)), "frame");

  const frameLevel = unionPolygons(framePlate, pockets);
  // An accent may lie on the ring itself, unless the ring belongs to a plate at its own level.
  const accents = loosePieces(accentRegions.filter((region) => region.attach === "glue" || region.attach === "frame"), "accent", plates ? frame.window : frame.body);
  for (const piece of accents) {
    const supported = polygonArea(clipPolygons(piece.polygons, frameLevel, "intersection")) / polygonArea(piece.polygons);
    if (supported < MIN_SUPPORT) warnings.push({ code: "unsupported", regionId: piece.id, message: `"${piece.name}" has little under it to glue to (${Math.round(supported * 100)}% supported).`, values: { name: piece.name, percent: Math.round(supported * 100) } });
  }
  // The top plate: the body again, opened where the layers below should show, and around each piece glued at its level.
  const topPlate = plates ? cutPlate(frame.silhouette, unionPolygons(openings(accentRegions), ...accents.map((piece) => piece.polygons)), "top") : [];

  const plate = (id: string, name: string, layer: LayerRole, polygons: Polygon[]): PlanPiece => ({ id, name, layer, kind: "plate", material: design.plates?.[layer] ?? layer, polygons, scores: [], fills: [], texts: [], paints: [] });
  const back = plate("back", "Back plate", "back", frame.silhouette);
  const front = plate("frame", "Frame", "frame", framePlate);
  const top = plates ? plate("top", "Top plate", "accent", topPlate) : undefined;
  // And over that, if the module asked for one, a rim plate: the body once more, less what it opened, plus
  // whatever it joined on. That part is not trimmed to the body: a banner may hang over the edge, which is
  // the point of it. It must still touch the rest of the plate, or it is left out like any stray part.
  const rimRegions = design.regions.filter((region) => region.layer === "rim" && (region.attach === "open" || region.attach === "frame"));
  const joinedOn = rimRegions.filter((region) => region.attach === "frame").map((region) => {
    const kept = withoutSlivers(simplifyPolygons(region.polygons, POINT_TOLERANCE_MM));
    if (!kept.length) warnings.push({ code: "empty-region", regionId: region.id, message: `"${region.name}" is outside the ornament or too thin to cut, so it was left out.`, values: { name: region.name } });
    return kept;
  });
  const rim = plates && rimRegions.length ? plate("rim", "Rim", "rim", cutPlate(unionPolygons(clipPolygons(frame.silhouette, openings(rimRegions), "difference"), ...joinedOn), [], "rim")) : undefined;
  // Crown pieces are glued on the rim plate, and only where there is rim plate to glue them to.
  const crown = rim ? loosePieces(design.regions.filter((region) => region.layer === "crown" && region.attach !== "paint"), "crown", rim.polygons) : [];
  const pieces = [back, front, ...inlays, ...(top ? [top] : []), ...accents, ...(rim ? [rim] : []), ...crown];

  // Placement outlines: each loose piece is drawn on whatever it will be glued to.
  for (const inlay of inlays) back.scores.push(...clipLines(outlines(inlay.polygons), back.polygons));
  for (const accent of accents) {
    for (const below of [front, ...inlays]) below.scores.push(...clipLines(outlines(accent.polygons), below.polygons));
  }

  if (rim) for (const piece of crown) rim.scores.push(...clipLines(outlines(piece.polygons), rim.polygons));

  // Areas to colour by hand: marked on every piece of their layer they lie on, outline scored. One that
  // lies on nothing is reported like any region that leaves nothing.
  for (const region of design.regions.filter((candidate) => candidate.attach === "paint")) {
    const drawn = simplifyPolygons(region.polygons, POINT_TOLERANCE_MM);
    let landed = false;
    for (const piece of pieces.filter((candidate) => candidate.layer === region.layer)) {
      // An area that only brushes the edge of the piece next door leaves a sliver there: nothing to colour, and
      // its outline would be scored as a stray mark.
      const area = clipPolygons(drawn, piece.polygons, "intersection").filter((polygon) => polygonArea([polygon]) >= PAINT_MIN_MM2);
      if (!area.length) continue;
      landed = true;
      piece.paints.push({ id: region.id, material: region.material, polygons: area, name: region.name });
      piece.scores.push(...outlines(area));
    }
    if (!landed) warnings.push({ code: "empty-region", regionId: region.id, message: `"${region.name}" is outside the ornament or too thin to cut, so it was left out.`, values: { name: region.name } });
  }

  // Artwork engraving lands on every piece of its layer that it crosses.
  for (const engraving of design.engravings) {
    for (const piece of pieces.filter((candidate) => candidate.layer === engraving.layer)) {
      if (engraving.kind === "line") piece.scores.push(...clipLines(engraving.paths, piece.polygons));
      // The paths of one engraving make one shape, by the even-odd rule: a path inside another is a hole, however they wind.
      else piece.fills.push(...clipPolygons(evenOddPolygons(engraving.paths), piece.polygons, "intersection"));
    }
  }

  // Where a caption can be engraved and seen. On the frame plate that is the plate. On the back plate it is
  // only what shows through the window: the frame plate is glued over the rest, ring and all.
  // And on a plate above those, that plate.
  const carrier: Record<LayerRole, PlanPiece> = { back, frame: front, accent: top ?? front, rim: rim ?? top ?? front, crown: rim ?? top ?? front };
  // A caption on the rim keeps out from under what is glued on it.
  const onRim = rim ? clipPolygons(rim.polygons, crown.flatMap((piece) => piece.polygons), "difference") : carrier.rim.polygons;
  const ground: Record<LayerRole, Polygon[]> = { back: clipPolygons(back.polygons, frame.window, "intersection"), frame: front.polygons, accent: carrier.accent.polygons, rim: onRim, crown: onRim };

  for (const text of design.texts) {
    if (!text.text.trim()) continue;
    // A caption on a region goes on that region's pieces, wherever the cut left them.
    const carriers = text.on !== undefined && text.at ? (piecesOf.get(text.on) ?? []) : undefined;
    if (carriers && !carriers.length) {
      warnings.push({ code: "text-clipped", message: `"${text.text}" does not fit on the piece it is meant for, so it was left out.`, values: { text: text.text } });
      continue;
    }
    const target = carrier[text.layer];
    const material = carriers ? carriers.flatMap((piece) => piece.polygons) : ground[text.layer];
    const layout = TEXT_LAYOUT[text.role];
    const x = text.at?.x ?? 0;
    const y = text.at?.y ?? layout.y * frame.artwork.heightMm;
    const wanted = text.at?.sizeMm ?? layout.size * frame.artwork.heightMm;
    /** The line at one size: the letters that find material, and the share of their area that does not. */
    const set = (sizeMm: number) => {
      const letters = outlineText(text.text, sizeMm, x, y);
      // Clipped to the material, so a letter can never be engraved off its edge, into a pocket or under the frame.
      const kept = clipPolygons(letters, material, "intersection");
      const whole = polygonArea(letters);
      // No area at all means the typeface drew nothing, which is reported as missing glyphs, not as clipping.
      // To a hundredth of a percent: the two areas are sums of thousands of terms and never quite equal.
      return { sizeMm, kept, clipped: whole > 0 ? Math.min(1, Math.max(0, Math.round((1 - polygonArea(kept) / whole) * 1e4) / 1e4)) : 0 };
    };

    // First by measure: shrink a long line to the width of material at mid-letter height. Widths are exact, the letters are measured.
    const room = widthAt(x, y - wanted / 3, material);
    const natural = textWidth(text.text, wanted);
    let line = set(room !== undefined && natural > room * TEXT_FILL ? (wanted * room * TEXT_FILL) / natural : wanted);
    // Then by result. One width at one height says nothing about a curved edge above or below it, a pocket
    // in the way, or a place with no material in the middle at all (`room` is undefined there). So look at
    // what clipping really took, and while that is too much try the line smaller, keeping the best seen.
    for (let step = 1; step <= TEXT_SHRINK_STEPS && line.clipped > TEXT_LOSS; step += 1) {
      const smaller = set(line.sizeMm * TEXT_SHRINK);
      if (smaller.clipped >= line.clipped) break;
      line = smaller;
    }

    // The record says what is on the piece: nothing, if every letter fell off.
    const placed: PlacedText = { id: text.id, role: text.role, text: text.text, x, y, sizeMm: line.sizeMm, widthMm: textWidth(text.text, line.sizeMm), clipped: line.clipped };
    for (const piece of carriers ?? [target]) {
      const letters = carriers ? clipPolygons(line.kept, piece.polygons, "intersection") : line.kept;
      piece.fills.push(...letters);
      if (line.clipped < 1 && (letters.length || !carriers)) piece.texts.push(placed);
    }
    if (line.clipped > TEXT_LOSS) {
      const where = carriers ? "the piece it is meant for" : text.layer === "back" ? "the part of the back plate that shows through the window" : target === rim ? "the rim" : target === top ? "the top plate" : "the frame plate";
      warnings.push({ code: "text-clipped", message: `"${text.text}" does not fit on ${where} where it is placed, so ${line.clipped < 1 ? "part of it" : "it"} was left out.`, values: { text: text.text } });
    }
    const missing = missingCharacters(text.text);
    if (missing.length) warnings.push({ code: "missing-glyphs", message: `The caption typeface has no ${missing.map((character) => `"${character}"`).join(", ")}, so ${missing.length > 1 ? "they were" : "it was"} left out of "${text.text}".`, values: { characters: missing.join(" "), text: text.text } });
  }

  return { frame, pieces, warnings };
}
