import type { Point2D, Polygon } from "../types.ts";

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function circle(centre: Point2D, radius: number, segments = 96): Point2D[] {
  return Array.from({ length: segments }, (_, index) => {
    const angle = (index / segments) * Math.PI * 2;
    return { x: centre.x + Math.cos(angle) * radius, y: centre.y + Math.sin(angle) * radius };
  });
}

export function rectangle(minX: number, minY: number, maxX: number, maxY: number): Point2D[] {
  return [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
}

export const solid = (outer: Point2D[]): Polygon => ({ outer, holes: [] });

function ringArea(ring: readonly Point2D[]): number {
  let twice = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const from = ring[index]!;
    const to = ring[(index + 1) % ring.length]!;
    twice += from.x * to.y - to.x * from.y;
  }
  return Math.abs(twice) / 2;
}

/** Area of material: outers minus holes. Assumes the polygons do not overlap. */
export function polygonArea(polygons: readonly Polygon[]): number {
  return polygons.reduce((total, polygon) => total + ringArea(polygon.outer) - polygon.holes.reduce((sum, hole) => sum + ringArea(hole), 0), 0);
}

function inRing(point: Point2D, ring: readonly Point2D[]): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index]!;
    const b = ring[previous]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Whether a point lies in the material of a polygon set (inside an outer ring and not in one of its holes). */
export function pointInPolygons(point: Point2D, polygons: readonly Polygon[]): boolean {
  return polygons.some((polygon) => inRing(point, polygon.outer) && !polygon.holes.some((hole) => inRing(point, hole)));
}

/** Area-weighted centre of a ring. */
export function ringCentroid(ring: readonly Point2D[]): Point2D {
  let twice = 0;
  let x = 0;
  let y = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const from = ring[index]!;
    const to = ring[(index + 1) % ring.length]!;
    const cross = from.x * to.y - to.x * from.y;
    twice += cross;
    x += (from.x + to.x) * cross;
    y += (from.y + to.y) * cross;
  }
  return twice === 0 ? { ...ring[0]! } : { x: x / (3 * twice), y: y / (3 * twice) };
}

export function polygonBounds(polygons: readonly Polygon[]): Bounds {
  const bounds: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const polygon of polygons) {
    for (const point of polygon.outer) {
      bounds.minX = Math.min(bounds.minX, point.x);
      bounds.minY = Math.min(bounds.minY, point.y);
      bounds.maxX = Math.max(bounds.maxX, point.x);
      bounds.maxY = Math.max(bounds.maxY, point.y);
    }
  }
  return bounds;
}

/** The points of an open run that matter: an end is kept, and so is any point further than `tolerance` from the line its neighbours leave. */
function thinned(run: readonly Point2D[], tolerance: number): Point2D[] {
  const keep = new Uint8Array(run.length);
  keep[0] = 1;
  keep[run.length - 1] = 1;
  const spans: [number, number][] = [[0, run.length - 1]];
  while (spans.length) {
    const [first, last] = spans.pop()!;
    const a = run[first]!;
    const b = run[last]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    let worst = 0;
    let at = -1;
    for (let index = first + 1; index < last; index += 1) {
      const point = run[index]!;
      const away = length === 0 ? Math.hypot(point.x - a.x, point.y - a.y) : Math.abs((b.x - a.x) * (a.y - point.y) - (a.x - point.x) * (b.y - a.y)) / length;
      if (away > worst) {
        worst = away;
        at = index;
      }
    }
    if (worst > tolerance) {
      keep[at] = 1;
      spans.push([first, at], [at, last]);
    }
  }
  return run.filter((_, index) => keep[index]);
}

/**
 * The same shapes with fewer points: no edge moves by more than
 * `toleranceMm`. Offsets of offsets pile up points a cut cannot tell apart,
 * and every boolean after them is slower for each one. A ring that would be
 * left with fewer than three points is kept as it was.
 */
export function simplifyPolygons(polygons: readonly Polygon[], toleranceMm: number): Polygon[] {
  const ring = (points: readonly Point2D[]): Point2D[] => {
    if (points.length < 8) return [...points];
    // A ring has no ends, so it is cut in two where it is widest and each half thinned between those two points.
    let far = 0;
    for (let index = 1; index < points.length; index += 1) {
      if (Math.hypot(points[index]!.x - points[0]!.x, points[index]!.y - points[0]!.y) > Math.hypot(points[far]!.x - points[0]!.x, points[far]!.y - points[0]!.y)) far = index;
    }
    const kept = [...thinned(points.slice(0, far + 1), toleranceMm).slice(0, -1), ...thinned([...points.slice(far), points[0]!], toleranceMm).slice(0, -1)];
    return kept.length >= 3 ? kept : [...points];
  };
  return polygons.map((polygon) => ({ outer: ring(polygon.outer), holes: polygon.holes.map(ring) }));
}

export function translatePolygons(polygons: readonly Polygon[], dx: number, dy: number): Polygon[] {
  const move = (ring: readonly Point2D[]) => ring.map((point) => ({ x: point.x + dx, y: point.y + dy }));
  return polygons.map((polygon) => ({ outer: move(polygon.outer), holes: polygon.holes.map(move) }));
}

/**
 * The convex hull of a set of points, as an open ring (Andrew's monotone
 * chain). Points on an edge of the hull are left out.
 */
export function convexHull(points: readonly Point2D[]): Point2D[] {
  const sorted = [...points].sort((left, right) => left.x - right.x || left.y - right.y).filter((point, index, all) => index === 0 || point.x !== all[index - 1]!.x || point.y !== all[index - 1]!.y);
  if (sorted.length < 3) return sorted;
  const turn = (origin: Point2D, a: Point2D, b: Point2D) => (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
  const half = (ordered: readonly Point2D[]) => {
    const chain: Point2D[] = [];
    for (const point of ordered) {
      while (chain.length >= 2 && turn(chain.at(-2)!, chain.at(-1)!, point) <= 0) chain.pop();
      chain.push(point);
    }
    chain.pop();
    return chain;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}
