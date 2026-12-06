import { clipLines, clipPolygons, offsetPolygons, unionPolygons } from "../geometry/clip.ts";
import { polygonArea } from "../geometry/shapes.ts";
import type { DesignRegion, DesignText, LayerRole, OrnamentDesign } from "../module/contract.ts";
import type { FrameConfigV1 } from "../project/config.ts";
import type { Point2D, Polygon } from "../types.ts";
import { missingCharacters, outlineText, textWidth } from "../text/outline.ts";
import { buildFrame, MIN_FEATURE_MM, type FrameGeometry } from "./frame.ts";

/** A detached part of the frame layer smaller than this, a square two minimum features across, is dropped without comment. */
const SPECK_MM2 = (2 * MIN_FEATURE_MM) ** 2;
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
  widthMm: number;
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
}

export interface PlanWarning {
  code: "empty-region" | "detached" | "unsupported" | "missing-glyphs";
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

/** Removes anything narrower than the minimum feature: shrink until it vanishes, then grow back. */
function withoutSlivers(polygons: Polygon[]): Polygon[] {
  return offsetPolygons(offsetPolygons(polygons, -MIN_FEATURE_MM / 2, "round"), MIN_FEATURE_MM / 2, "round");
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

/**
 * The width of material around x = 0 at height `y`: what a centred line may
 * span. Undefined when there is no material there to measure.
 */
function widthAt(y: number, polygons: Polygon[]): number | undefined {
  const across = clipLines([[{ x: -1000, y }, { x: 1000, y }]], polygons).find((line) => Math.min(line[0]!.x, line.at(-1)!.x) <= 0 && Math.max(line[0]!.x, line.at(-1)!.x) >= 0);
  if (!across) return undefined;
  return 2 * Math.min(-Math.min(across[0]!.x, across.at(-1)!.x), Math.max(across[0]!.x, across.at(-1)!.x));
}

export function planOrnament(design: OrnamentDesign, config: FrameConfigV1): OrnamentPlan {
  const frame = buildFrame(config);
  const warnings: PlanWarning[] = [];

  /** A region clipped to where it may go, minus slivers. Reports a region that leaves nothing. */
  const fitted = (region: DesignRegion, bound: Polygon[]): Polygon[] => {
    const kept = withoutSlivers(clipPolygons(region.polygons, bound, "intersection"));
    if (!kept.length) warnings.push({ code: "empty-region", regionId: region.id, message: `"${region.name}" is outside the ornament or too thin to cut, so it was left out.`, values: { name: region.name } });
    return kept;
  };

  /** Loose regions of one layer as pieces. Where they overlap, the later region keeps the area. */
  const loosePieces = (regions: DesignRegion[], layer: "frame" | "accent", bound: Polygon[]): PlanPiece[] => {
    let claimed: Polygon[] = [];
    const pieces: PlanPiece[] = [];
    for (const region of [...regions].reverse()) {
      const visible = withoutSlivers(clipPolygons(fitted(region, bound), claimed, "difference"));
      claimed = unionPolygons(claimed, visible);
      pieces.unshift(...visible.map((polygon, index): PlanPiece => ({
        id: visible.length > 1 ? `${region.id}-${index + 1}` : region.id,
        name: visible.length > 1 ? `${region.name} ${index + 1}` : region.name,
        layer,
        kind: "loose",
        material: region.material,
        polygons: [polygon],
        scores: [],
        fills: [],
        texts: [],
      })));
    }
    return pieces;
  };

  const frameRegions = design.regions.filter((region) => region.layer === "frame");
  const bridged = frameRegions.filter((region) => region.attach === "frame");
  const inlays = loosePieces(frameRegions.filter((region) => region.attach === "glue"), "frame", frame.window);

  // The frame plate: ring plus bridged artwork, with a pocket for every inlay.
  const pockets = unionPolygons(...inlays.map((piece) => piece.polygons));
  const joined = unionPolygons(frame.ring, ...bridged.map((region) => fitted(region, frame.body)));
  // The plate is the part that carries the ring, and with it the hanger: not simply the largest part.
  // A bridged region that reaches nothing can be bigger than the ring and must still be the one left out.
  const onRing = (island: Polygon) => polygonArea(clipPolygons([island], frame.ring, "intersection"));
  const islands = withoutSlivers(clipPolygons(joined, pockets, "difference")).sort((left, right) => onRing(right) - onRing(left));
  const framePlate = islands.slice(0, 1);
  // Left out, and worth telling the module's author about, unless it is a speck: where pockets nearly
  // touch, the rounding of the minimum-feature rule can leave a crumb between them that nobody drew.
  const detached = islands.slice(1).filter((island) => polygonArea([island]) >= SPECK_MM2);
  if (detached.length) {
    warnings.push({ code: "detached", message: `${detached.length} part(s) of the frame layer do not reach the ring and were left out. Bridge them to the ring or make them glued pieces.`, values: { count: detached.length } });
  }

  const frameLevel = unionPolygons(framePlate, pockets);
  const accents = loosePieces(design.regions.filter((region) => region.layer === "accent"), "accent", frame.body);
  for (const piece of accents) {
    const supported = polygonArea(clipPolygons(piece.polygons, frameLevel, "intersection")) / polygonArea(piece.polygons);
    if (supported < MIN_SUPPORT) warnings.push({ code: "unsupported", regionId: piece.id, message: `"${piece.name}" has little under it to glue to (${Math.round(supported * 100)}% supported).`, values: { name: piece.name, percent: Math.round(supported * 100) } });
  }

  const plate = (id: string, name: string, layer: LayerRole, polygons: Polygon[]): PlanPiece => ({ id, name, layer, kind: "plate", material: layer, polygons, scores: [], fills: [], texts: [] });
  const back = plate("back", "Back plate", "back", frame.silhouette);
  const front = plate("frame", "Frame", "frame", framePlate);
  const pieces = [back, front, ...inlays, ...accents];

  // Placement outlines: each loose piece is drawn on whatever it will be glued to.
  for (const inlay of inlays) back.scores.push(...clipLines(outlines(inlay.polygons), back.polygons));
  for (const accent of accents) {
    for (const below of [front, ...inlays]) below.scores.push(...clipLines(outlines(accent.polygons), below.polygons));
  }

  // Artwork engraving lands on every piece of its layer that it crosses.
  for (const engraving of design.engravings) {
    for (const piece of pieces.filter((candidate) => candidate.layer === engraving.layer)) {
      if (engraving.kind === "line") piece.scores.push(...clipLines(engraving.paths, piece.polygons));
      else piece.fills.push(...clipPolygons(engraving.paths.map((outer) => ({ outer, holes: [] })), piece.polygons, "intersection"));
    }
  }

  for (const text of design.texts) {
    const target = text.layer === "back" ? back : text.layer === "frame" ? front : undefined;
    if (!target || !text.text.trim()) continue;
    const layout = TEXT_LAYOUT[text.role];
    const y = layout.y * frame.artwork.heightMm;
    const wanted = layout.size * frame.artwork.heightMm;
    // Shrink a long line until it fits the material at mid-letter height. Widths are exact: the letters are measured, not guessed.
    const room = widthAt(y - wanted / 3, target.polygons);
    const natural = textWidth(text.text, wanted);
    const sizeMm = room !== undefined && natural > room * TEXT_FILL ? (wanted * room * TEXT_FILL) / natural : wanted;
    // Clipped to the piece, so a letter can never be engraved off its edge or into a pocket.
    target.fills.push(...clipPolygons(outlineText(text.text, sizeMm, 0, y), target.polygons, "intersection"));
    target.texts.push({ id: text.id, role: text.role, text: text.text, x: 0, y, sizeMm, widthMm: textWidth(text.text, sizeMm) });
    const missing = missingCharacters(text.text);
    if (missing.length) warnings.push({ code: "missing-glyphs", message: `The caption typeface has no ${missing.map((character) => `"${character}"`).join(", ")}, so ${missing.length > 1 ? "they were" : "it was"} left out of "${text.text}".`, values: { characters: missing.join(" "), text: text.text } });
  }

  return { frame, pieces, warnings };
}
