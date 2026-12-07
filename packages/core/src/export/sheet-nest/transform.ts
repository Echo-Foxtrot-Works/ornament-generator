import type { Bounds } from "../../geometry/shapes.ts";
import type { Point2D } from "../../types.ts";

export interface RigidTransform {
  rotationDeg: number;
  x: number;
  y: number;
}

/** Sine and cosine of a turn, exact for the quarter turns: a piece turned 90° keeps its coordinates clean. */
function turn(rotationDeg: number): { cos: number; sin: number } {
  const quarter = (((rotationDeg % 360) + 360) % 360) / 90;
  if (Number.isInteger(quarter)) return { cos: [1, 0, -1, 0][quarter]!, sin: [0, 1, 0, -1][quarter]! };
  const radians = (rotationDeg * Math.PI) / 180;
  return { cos: Math.cos(radians), sin: Math.sin(radians) };
}

/** `R(rotationDeg) · p + (x, y)`, as a function of the point. */
export function rigid(transform: RigidTransform): (point: Point2D) => Point2D {
  const { cos, sin } = turn(transform.rotationDeg);
  return (point) => ({ x: cos * point.x - sin * point.y + transform.x, y: sin * point.x + cos * point.y + transform.y });
}

export function transformPoints(points: readonly Point2D[], transform: RigidTransform): Point2D[] {
  return points.map(rigid(transform));
}

/** Bounds of the points after turning them about the origin. */
export function rotatedBounds(points: readonly Point2D[], rotationDeg: number): Bounds {
  const place = rigid({ rotationDeg, x: 0, y: 0 });
  const bounds = { minX: Number.POSITIVE_INFINITY, minY: Number.POSITIVE_INFINITY, maxX: Number.NEGATIVE_INFINITY, maxY: Number.NEGATIVE_INFINITY };
  for (const point of points) {
    const { x, y } = place(point);
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.maxY = Math.max(bounds.maxY, y);
  }
  return bounds;
}
