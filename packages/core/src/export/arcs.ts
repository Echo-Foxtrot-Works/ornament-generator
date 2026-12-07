import type { Point2D } from "../types.ts";

/**
 * Finding the arcs in an outline.
 *
 * Every shape here is a polygon by the time it is exported: a circle is 96
 * short lines, and a rounded corner a dozen. A laser driven along those stops
 * and starts at each joint, which is slow and shows on the edge. Where a run of
 * points lies on one circle the file can say so, and the machine moves in one
 * sweep. Nothing is invented: a run is only an arc if every point of it is on
 * the circle to within a few microns.
 */

/** How far a point may be from the circle and still be on it. Coordinates are kept to a tenth of a micron. */
const TOLERANCE_MM = 0.005;
/** A run is at least this many points: three define a circle, so they prove nothing. */
const MIN_POINTS = 5;
/** Beyond this a run is a straight edge with noise on it, not a curve. */
const MAX_RADIUS_MM = 1000;
/** Points further apart than this round the circle are corners of a polygon, not samples of a curve. */
const MAX_STEP = Math.PI / 9;
/** One arc command turns no more than this, so it never needs the large-arc flag and is never a whole circle, which endpoints cannot describe. */
const MAX_SWEEP = Math.PI * 0.9;

interface Circle {
  x: number;
  y: number;
  r: number;
}

/** One step of an outline: a straight line to a point, or an arc to it. */
export type OutlineStep = { kind: "line"; to: Point2D } | { kind: "arc"; to: Point2D; radius: number; clockwise: boolean };

function circumcircle(a: Point2D, b: Point2D, c: Point2D): Circle | undefined {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) return undefined;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - x, a.y - y);
  return r <= MAX_RADIUS_MM ? { x, y, r } : undefined;
}

/** The angle from one point to the next as seen from the centre. Positive is clockwise on the page, where y runs down. */
function step(circle: Circle, from: Point2D, to: Point2D): number {
  const ux = from.x - circle.x;
  const uy = from.y - circle.y;
  const vx = to.x - circle.x;
  const vy = to.y - circle.y;
  return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
}

/** Whether points `from` to `to` all lie on the circle, each a short step on from the last, all the same way round. */
function onCircle(points: readonly Point2D[], from: number, to: number, circle: Circle): boolean {
  let direction = 0;
  for (let index = from; index <= to; index += 1) {
    const point = points[index]!;
    if (Math.abs(Math.hypot(point.x - circle.x, point.y - circle.y) - circle.r) > TOLERANCE_MM) return false;
    if (index === from) continue;
    const turned = step(circle, points[index - 1]!, point);
    if (turned === 0 || Math.abs(turned) > MAX_STEP) return false;
    if (direction && Math.sign(turned) !== direction) return false;
    direction = Math.sign(turned);
  }
  return true;
}

/**
 * The circle through a run of points. Where the run is long enough it is drawn through points inside it and
 * not its ends: an arc that was cut off by another shape ends on a corner, which a kerf offset moves a few
 * microns off the circle, and a circle hung on that corner misses the far end of the arc.
 */
function through(points: readonly Point2D[], from: number, to: number): Circle | undefined {
  const inset = to - from >= 6 ? 1 : 0;
  return circumcircle(points[from + inset]!, points[(from + to) >> 1]!, points[to - inset]!);
}

interface Run {
  from: number;
  to: number;
  circle?: Circle;
}

/** The outline as runs: each a single line to the next point, or as many points as lie on one circle. */
function runs(points: readonly Point2D[]): Run[] {
  const found: Run[] = [];
  const last = points.length - 1;
  let index = 0;
  while (index < last) {
    let cornered = false;
    let end = index + MIN_POINTS - 1;
    let circle = end <= last ? through(points, index, end) : undefined;
    if (!circle || !onCircle(points, index, end, circle)) {
      found.push({ from: index, to: index + 1 });
      index += 1;
      continue;
    }
    // Longer, a point at a time. A circle through three points close together is known only roughly,
    // so when the next point misses it the circle is drawn again through the whole run so far.
    while (end < last) {
      if (onCircle(points, end, end + 1, circle)) {
        end += 1;
        continue;
      }
      const wider = through(points, index, end + 1);
      if (wider && onCircle(points, index, end + 1, wider)) {
        circle = wider;
        end += 1;
        continue;
      }
      // It may be the first point that is off the circle, and not the next: a corner the arc was cut off at.
      const later = through(points, index + 1, end + 1);
      if (later && onCircle(points, index + 1, end + 1, later)) cornered = true;
      break;
    }
    if (cornered) {
      found.push({ from: index, to: index + 1 });
      index += 1;
      continue;
    }
    // The circle that fits the whole run: the first was fitted to its first few points.
    const whole = through(points, index, end);
    if (whole && onCircle(points, index, end, whole)) found.push({ from: index, to: end, circle: whole });
    else if (end - index >= 6) {
      // The run began on a corner that is not on the arc after it. That is a line to the arc's first point; fit again from there.
      found.push({ from: index, to: index + 1 });
      index += 1;
      continue;
    } else found.push({ from: index, to: end, circle });
    index = end;
  }
  return found;
}

const sameCircle = (left: Circle, right: Circle) => Math.hypot(left.x - right.x, left.y - right.y) <= 2 * TOLERANCE_MM && Math.abs(left.r - right.r) <= 2 * TOLERANCE_MM;

/**
 * An outline as lines and arcs. `closed` says the last point joins the first;
 * the steps then end back at the first point. The first point itself is where
 * the outline starts and is not among the steps: for a closed outline that
 * began part-way round an arc it is moved to that arc's start, so the arc is
 * written whole. Read `start` for it.
 */
export function outlineSteps(points: readonly Point2D[], closed = false): { start: Point2D; steps: OutlineStep[] } {
  if (points.length < 2) return { start: points[0] ?? { x: 0, y: 0 }, steps: [] };
  let path = closed ? [...points, points[0]!] : [...points];
  let found = runs(path);
  const first = found[0]!;
  const final = found.at(-1)!;
  // A closed outline may have been started in the middle of an arc. Start it where that arc starts.
  if (closed && found.length > 1 && first.circle && final.circle && sameCircle(first.circle, final.circle)) {
    path = [...points.slice(final.from), ...points.slice(0, final.from), points[final.from]!];
    found = runs(path);
  }
  const steps: OutlineStep[] = [];
  for (const run of found) {
    if (!run.circle) {
      steps.push({ kind: "line", to: path[run.to]! });
      continue;
    }
    // As few commands as will carry it, none turning more than MAX_SWEEP.
    let swept = 0;
    for (let index = run.from + 1; index <= run.to; index += 1) {
      const turned = step(run.circle, path[index - 1]!, path[index]!);
      const next = index < run.to ? step(run.circle, path[index]!, path[index + 1]!) : 0;
      swept += turned;
      if (index === run.to || Math.abs(swept + next) > MAX_SWEEP) {
        steps.push({ kind: "arc", to: path[index]!, radius: run.circle.r, clockwise: swept > 0 });
        swept = 0;
      }
    }
  }
  return { start: path[0]!, steps };
}
