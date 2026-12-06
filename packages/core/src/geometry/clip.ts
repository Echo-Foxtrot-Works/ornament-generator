import ClipperLib from "clipper-lib";
import type { Point2D, Polygon } from "../types.ts";

// Clipper works on an integer grid; this one is 0.1 µm.
const SCALE = 10_000;
// How far a round join may stray from a true arc.
const ARC_TOLERANCE_MM = 0.02;

const toPath = (points: readonly Point2D[]): ClipperLib.Path => points.map((point) => ({ X: Math.round(point.x * SCALE), Y: Math.round(point.y * SCALE) }));
const fromPath = (path: ClipperLib.Path): Point2D[] => path.map((point) => ({ x: point.X / SCALE, y: point.Y / SCALE }));

/** Outers wound positive and holes negative, so non-zero filling reads every ring of the set as one region. */
function toPaths(polygons: readonly Polygon[]): ClipperLib.Paths {
  return polygons.flatMap((polygon) => {
    const outer = toPath(polygon.outer);
    if (ClipperLib.Clipper.Area(outer) < 0) outer.reverse();
    return [outer, ...polygon.holes.map((hole) => {
      const path = toPath(hole);
      if (ClipperLib.Clipper.Area(path) > 0) path.reverse();
      return path;
    })];
  }).filter((path) => path.length >= 3);
}

function fromTree(tree: ClipperLib.PolyTree): Polygon[] {
  return ClipperLib.JS.PolyTreeToExPolygons(tree)
    .filter((polygon) => polygon.outer.length >= 3)
    .map((polygon) => ({ outer: fromPath(polygon.outer), holes: polygon.holes.filter((hole) => hole.length >= 3).map(fromPath) }));
}

const CLIP_TYPES = {
  difference: ClipperLib.ClipType.ctDifference,
  intersection: ClipperLib.ClipType.ctIntersection,
  union: ClipperLib.ClipType.ctUnion,
} as const;

function execute(subject: ClipperLib.Paths, clip: ClipperLib.Paths, operation: keyof typeof CLIP_TYPES, subjectFill = ClipperLib.PolyFillType.pftNonZero): Polygon[] {
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
  clipper.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  clipper.Execute(CLIP_TYPES[operation], tree, subjectFill, ClipperLib.PolyFillType.pftNonZero);
  return fromTree(tree);
}

/** A boolean of two polygon sets. Each set is treated as the union of its polygons. */
export function clipPolygons(subject: readonly Polygon[], clip: readonly Polygon[], operation: keyof typeof CLIP_TYPES): Polygon[] {
  return execute(toPaths(subject), toPaths(clip), operation);
}

export function unionPolygons(...sets: readonly (readonly Polygon[])[]): Polygon[] {
  return execute(toPaths(sets.flat()), [], "union");
}

/**
 * Closed rings as they wind, filled by the non-zero rule: how a font describes
 * a glyph, with a counter (the hole in an "o") wound against its outline.
 * Unlike the other functions here, the rings are not re-wound first.
 */
export function nonZeroPolygons(rings: readonly (readonly Point2D[])[]): Polygon[] {
  return execute(rings.filter((ring) => ring.length >= 3).map(toPath), [], "union");
}

/**
 * Closed rings filled by the even-odd rule: a point is inside when an odd
 * number of rings enclose it. A ring inside another is a hole whichever way
 * either winds, which the non-zero rule only gives when they wind against
 * each other; hand-drawn artwork makes no such promise. The price is that
 * where two rings partly overlap, the overlap is outside.
 */
export function evenOddPolygons(rings: readonly (readonly Point2D[])[]): Polygon[] {
  return execute(rings.filter((ring) => ring.length >= 3).map(toPath), [], "union", ClipperLib.PolyFillType.pftEvenOdd);
}

/**
 * Grows (positive) or shrinks (negative) a polygon set. Holes move the other
 * way, as they do when the material around them grows. Parts that shrink to
 * nothing disappear; parts that grow into each other merge.
 */
export function offsetPolygons(polygons: readonly Polygon[], distanceMm: number, join: "miter" | "round" = "round"): Polygon[] {
  if (Math.abs(distanceMm) < 1e-9) return unionPolygons(polygons);
  const offsetter = new ClipperLib.ClipperOffset(2, ARC_TOLERANCE_MM * SCALE);
  offsetter.AddPaths(toPaths(polygons), join === "round" ? ClipperLib.JoinType.jtRound : ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
  const solution: ClipperLib.Paths = [];
  offsetter.Execute(solution, distanceMm * SCALE);
  // The offsetter returns loose rings (outers positive, holes negative); a union nests them.
  return execute(solution.filter((path) => path.length >= 3), [], "union");
}

/** Open polylines thickened into bands with round ends and joins; bands that touch merge. */
export function strokeLines(lines: readonly (readonly Point2D[])[], halfWidthMm: number): Polygon[] {
  const offsetter = new ClipperLib.ClipperOffset(2, ARC_TOLERANCE_MM * SCALE);
  offsetter.AddPaths(lines.filter((line) => line.length >= 2).map(toPath), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
  const solution: ClipperLib.Paths = [];
  offsetter.Execute(solution, halfWidthMm * SCALE);
  return execute(solution.filter((path) => path.length >= 3), [], "union");
}

/** The parts of open polylines that lie inside a polygon set. */
export function clipLines(lines: readonly (readonly Point2D[])[], polygons: readonly Polygon[]): Point2D[][] {
  const subject = lines.filter((line) => line.length >= 2).map(toPath);
  if (!subject.length || !polygons.length) return [];
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(subject, ClipperLib.PolyType.ptSubject, false);
  clipper.AddPaths(toPaths(polygons), ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  clipper.Execute(ClipperLib.ClipType.ctIntersection, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return ClipperLib.Clipper.OpenPathsFromPolyTree(tree).filter((path) => path.length >= 2).map(fromPath);
}
