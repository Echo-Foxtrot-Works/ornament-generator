import { offsetPolygons } from "../geometry/clip.ts";
import { polygonArea, polygonBounds, type Bounds } from "../geometry/shapes.ts";
import type { OrnamentPlan, PlanPiece } from "../ornament/stack.ts";
import type { Point2D } from "../types.ts";
import { creditElement, CUT_LINE, ENGRAVE_FILL, ENGRAVE_LINE, curvedPathData, escapeXml, formatNumber, pathData, safeName, uniqueNames } from "./svg-primitives.ts";

export interface OrnamentSvgOptions {
  /** Width of the laser's cut. Outer edges move out by half of it and holes in, so pieces come out at size. */
  kerfMm: number;
  /** Space between pieces on the sheet and around its edge. */
  gapMm?: number;
  /** A credit the data's licence requires, written into the file as its description. */
  credit?: string;
  /**
   * The width at which the row of pieces starts again underneath: for a box,
   * whose panels in one row would be a metre wide. Unset, there is one row.
   */
  wrapMm?: number;
}

const STROKE_MM = 0.1;

/** A piece's extent on the sheet: its outline grown by half the kerf. */
export function cutBounds(piece: PlanPiece, kerfMm: number): Bounds {
  return polygonBounds(offsetPolygons(piece.polygons, kerfMm / 2, "miter"));
}

/**
 * One piece as a named root group, moved by (dx, dy). `idPrefix` says which
 * ornament a piece belongs to when several share a sheet. Every id in a file
 * must be asked of the same `names`, which keeps them unique whatever the
 * pieces are called.
 *
 * The shapes sit directly in the group, with no group per operation: Atomm
 * wants processing elements straight inside the part, and each shape already
 * carries its operation in its colour. Their order is the order of work:
 * - engraving before any cut, while the sheet still holds the piece flat;
 * - then, for each outline, its holes before its outer edge. Once the outer
 *   edge is cut the piece is free to drop or tilt, and a hole or pocket cut
 *   after that lands in the wrong place.
 */
export function pieceGroup(piece: PlanPiece, kerfMm: number, dx: number, dy: number, idPrefix = "", names: (name: string) => string = uniqueNames()): string {
  const moved = (points: readonly Point2D[]) => points.map((point) => ({ x: point.x + dx, y: point.y + dy }));
  const id = names(safeName(`${idPrefix}${piece.id}`));
  const cutPath = (ring: readonly Point2D[], polygon: number, number: number) => `<path id="${names(`${id}-cut-${polygon}-${number}`)}" d="${curvedPathData(moved(ring), true)}" ${CUT_LINE} stroke-width="${STROKE_MM}"/>`;

  const engrave = [
    ...piece.fills.map((polygon, index) => `<path id="${names(`${id}-fill-${index + 1}`)}" d="${[polygon.outer, ...polygon.holes].map((ring) => pathData(moved(ring), true)).join(" ")}" fill="${ENGRAVE_FILL}" fill-rule="evenodd" stroke="none"/>`),
    ...piece.scores.map((line, index) => `<path id="${names(`${id}-score-${index + 1}`)}" d="${curvedPathData(moved(line))}" ${ENGRAVE_LINE} stroke-width="${STROKE_MM}"/>`),
  ];
  // Ids keep counting the outer ring as 1, so a path is named the same wherever it comes in the file.
  // Smallest outline first: one that lies in another's hole is on the offcut, and has to be cut before the offcut drops.
  const cut = offsetPolygons(piece.polygons, kerfMm / 2, "miter")
    .map((polygon, index) => ({ polygon, number: index + 1, extent: polygonArea([{ outer: polygon.outer, holes: [] }]) }))
    .sort((left, right) => left.extent - right.extent)
    .flatMap(({ polygon, number }) => [...polygon.holes.map((hole, index) => cutPath(hole, number, index + 2)), cutPath(polygon.outer, number, 1)]);

  return `<g id="${id}" data-name="${escapeXml(piece.name)}" data-layer="${piece.layer}" data-material="${escapeXml(piece.material)}">${engrave.join("")}${cut.join("")}</g>`;
}

/**
 * Every piece of one ornament in a row, at physical size in millimetres. Each
 * piece is a named root group, so it shows as one object in Atomm Studio, and
 * coordinates are absolute (no transforms) so importers cannot misplace them.
 *
 * Engraving comes before cutting within each piece, not across the file: all
 * engraving first would need each piece split over two root groups, and one
 * group per piece is what makes it one object. Nothing is lost by it. Pieces
 * lie side by side, never inside one another, so cutting one free leaves the
 * others held by the sheet.
 */
export function ornamentSvg(plan: Pick<OrnamentPlan, "pieces">, options: OrnamentSvgOptions): string {
  const gap = options.gapMm ?? 3;
  let cursor = gap;
  let top = gap;
  let rowHeight = 0;
  let widest = 0;
  const names = uniqueNames();
  const groups = plan.pieces.filter((piece) => piece.polygons.length).map((piece) => {
    const bounds = cutBounds(piece, options.kerfMm);
    const span = bounds.maxX - bounds.minX;
    // A piece wider than the row is long still gets a row, to itself.
    if (options.wrapMm !== undefined && cursor > gap && cursor + span + gap > options.wrapMm) {
      cursor = gap;
      top += rowHeight + gap;
      rowHeight = 0;
    }
    const group = pieceGroup(piece, options.kerfMm, cursor - bounds.minX, top - bounds.minY, "", names);
    cursor += span + gap;
    widest = Math.max(widest, cursor);
    rowHeight = Math.max(rowHeight, bounds.maxY - bounds.minY);
    return group;
  });
  const width = formatNumber(Math.max(widest, gap));
  const height = formatNumber(groups.length ? top + rowHeight + gap : 0);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">${creditElement(options.credit)}${groups.join("")}</svg>`;
}
