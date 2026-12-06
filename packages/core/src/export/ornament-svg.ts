import { offsetPolygons } from "../geometry/clip.ts";
import { polygonBounds, type Bounds } from "../geometry/shapes.ts";
import type { OrnamentPlan, PlanPiece } from "../ornament/stack.ts";
import type { Point2D } from "../types.ts";
import { CUT_LINE, ENGRAVE_FILL, ENGRAVE_LINE, escapeXml, formatNumber, pathData, safeName } from "./svg-primitives.ts";

export interface OrnamentSvgOptions {
  /** Width of the laser's cut. Outer edges move out by half of it and holes in, so pieces come out at size. */
  kerfMm: number;
  /** Space between pieces on the sheet and around its edge. */
  gapMm?: number;
}

const STROKE_MM = 0.1;

/** A piece's extent on the sheet: its outline grown by half the kerf. */
export function cutBounds(piece: PlanPiece, kerfMm: number): Bounds {
  return polygonBounds(offsetPolygons(piece.polygons, kerfMm / 2, "miter"));
}

/**
 * One piece as a named root group, moved by (dx, dy). `idPrefix` keeps ids
 * unique when pieces of several ornaments share a sheet.
 */
export function pieceGroup(piece: PlanPiece, kerfMm: number, dx: number, dy: number, idPrefix = ""): string {
  const moved = (points: readonly Point2D[]) => points.map((point) => ({ x: point.x + dx, y: point.y + dy }));
  const id = safeName(`${idPrefix}${piece.id}`);
  const cuts = offsetPolygons(piece.polygons, kerfMm / 2, "miter");

  const engrave = [
    ...piece.fills.map((polygon, index) => `<path id="${id}-fill-${index + 1}" d="${[polygon.outer, ...polygon.holes].map((ring) => pathData(moved(ring), true)).join(" ")}" fill="${ENGRAVE_FILL}" fill-rule="evenodd" stroke="none"/>`),
    ...piece.scores.map((line, index) => `<path id="${id}-score-${index + 1}" d="${pathData(moved(line))}" ${ENGRAVE_LINE} stroke-width="${STROKE_MM}"/>`),
  ];
  const cut = cuts.flatMap((polygon, polygonIndex) => [polygon.outer, ...polygon.holes].map((ring, ringIndex) =>
    `<path id="${id}-cut-${polygonIndex + 1}-${ringIndex + 1}" d="${pathData(moved(ring), true)}" ${CUT_LINE} stroke-width="${STROKE_MM}"/>`));

  // Engraving first: a piece can shift once it is cut free.
  return `<g id="${id}" data-name="${escapeXml(piece.name)}" data-layer="${piece.layer}" data-material="${escapeXml(piece.material)}">`
    + (engrave.length ? `<g id="${id}-engrave">${engrave.join("")}</g>` : "")
    + `<g id="${id}-cut">${cut.join("")}</g></g>`;
}

/**
 * Every piece of one ornament in a row, at physical size in millimetres. Each
 * piece is a named root group, so it shows as one object in Atomm Studio, and
 * coordinates are absolute (no transforms) so importers cannot misplace them.
 */
export function ornamentSvg(plan: OrnamentPlan, options: OrnamentSvgOptions): string {
  const gap = options.gapMm ?? 3;
  let cursor = gap;
  let height = 0;
  const groups = plan.pieces.filter((piece) => piece.polygons.length).map((piece) => {
    const bounds = cutBounds(piece, options.kerfMm);
    const group = pieceGroup(piece, options.kerfMm, cursor - bounds.minX, gap - bounds.minY);
    cursor += bounds.maxX - bounds.minX + gap;
    height = Math.max(height, bounds.maxY - bounds.minY + 2 * gap);
    return group;
  });
  const width = formatNumber(cursor);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${formatNumber(height)}mm" viewBox="0 0 ${width} ${formatNumber(height)}">${groups.join("")}</svg>`;
}
