import type { Point2D, Polygon } from "@ornaments/core";
import type { CourseModel, HoleModel } from "../model.ts";
import { createRng, type Rng } from "../rng.ts";

const YARDS_PER_METRE = 1.0936;
const CENTRELINE_SAMPLES = 48;

// Two common par-36 nines; each nine of a course is one of them, shuffled.
const NINES: readonly (readonly HoleModel["par"][])[] = [
  [4, 4, 3, 5, 4, 4, 3, 4, 5],
  [4, 5, 4, 3, 4, 4, 5, 3, 4],
];

/** Tee-to-green distance in metres. */
const LENGTH_M: Record<HoleModel["par"], readonly [number, number]> = {
  3: [120, 195],
  4: [300, 410],
  5: [450, 530],
};

function cubic(p0: Point2D, p1: Point2D, p2: Point2D, p3: Point2D, samples: number): Point2D[] {
  return Array.from({ length: samples }, (_, index) => {
    const t = index / (samples - 1);
    const u = 1 - t;
    return {
      x: u ** 3 * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t ** 3 * p3.x,
      y: u ** 3 * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t ** 3 * p3.y,
    };
  });
}

/** Unit vector to the left of the line of play at sample `index`. */
function normalAt(line: Point2D[], index: number): Point2D {
  const before = line[Math.max(0, index - 1)]!;
  const after = line[Math.min(line.length - 1, index + 1)]!;
  const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
  return { x: -(after.y - before.y) / length, y: (after.x - before.x) / length };
}

/** How far a blob can reach beyond its nominal radius: both of its waves cresting together. */
const BLOB_REACH = 1.24;
/** Rough left between a par 3's pond and its line of play, in metres. */
const POND_CLEAR_M = 8;

/** An organic closed shape: an ellipse whose radius wanders a little, turned by `rotation`. */
function blob(rng: Rng, centre: Point2D, radiusX: number, radiusY: number, rotation: number, segments = 40): Polygon {
  const wobble = [2, 3].map((lobes) => ({ lobes, amount: rng.range(0.03, 0.12), phase: rng.range(0, Math.PI * 2) }));
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return {
    holes: [],
    outer: Array.from({ length: segments }, (_, index) => {
      const angle = (index / segments) * Math.PI * 2;
      const radius = 1 + wobble.reduce((sum, wave) => sum + wave.amount * Math.cos(wave.lobes * angle + wave.phase), 0);
      const x = Math.cos(angle) * radiusX * radius;
      const y = Math.sin(angle) * radiusY * radius;
      return { x: centre.x + x * cos - y * sin, y: centre.y + x * sin + y * cos };
    }),
  };
}

/** The mown strip from the landing area to just short of the green, wider in the middle and rounded at both ends. */
function fairway(rng: Rng, line: Point2D[], length: number, halfWidth: number): Polygon {
  const first = Math.round((110 / length) * (line.length - 1));
  const last = Math.round((1 - 26 / length) * (line.length - 1));
  const waves = rng.range(1, 2.5);
  const phase = rng.range(0, Math.PI * 2);
  const side = (sign: 1 | -1) => Array.from({ length: last - first + 1 }, (_, step) => {
    const index = first + step;
    const along = step / (last - first);
    const width = halfWidth * (1 + 0.22 * Math.sin(along * Math.PI * 2 * waves + phase)) * Math.sin(along * Math.PI) ** 0.4;
    const normal = normalAt(line, index);
    return { x: line[index]!.x + sign * normal.x * width, y: line[index]!.y + sign * normal.y * width };
  });
  // Both sides meet at the ends, where the width is zero; drop the repeated end points.
  return { outer: [...side(1), ...side(-1).reverse().slice(1, -1)], holes: [] };
}

/** One hole on its own plane: the tee at the origin, play running north. */
export function proceduralHole(number: number, par: HoleModel["par"], rng: Rng): HoleModel {
  const length = rng.range(...LENGTH_M[par]);
  // A par 3 is nearly straight; longer holes bend once, and some par 5s bend back.
  const bend = rng.sign() * (par === 3 ? rng.range(0, 0.05) : rng.range(0.08, 0.3)) * length;
  const second = par === 5 && rng.chance(0.5) ? -bend * rng.range(0.3, 0.8) : bend * rng.range(0.6, 1.1);
  const centreline = cubic({ x: 0, y: 0 }, { x: bend, y: length * 0.4 }, { x: second, y: length * 0.75 }, { x: 0, y: length }, CENTRELINE_SAMPLES);
  const at = (t: number) => {
    const index = Math.round(t * (CENTRELINE_SAMPLES - 1));
    return { point: centreline[index]!, normal: normalAt(centreline, index) };
  };

  const halfWidth = rng.range(14, 20);
  const greenRadius = rng.range(11, 15) + (par === 3 ? 2 : 0);
  const greenCentre = centreline.at(-1)!;
  const green = blob(rng, greenCentre, greenRadius, greenRadius * rng.range(0.8, 1), rng.range(0, Math.PI));

  // Greenside bunkers sit to the sides and behind, never across the approach from the south.
  const bunkers: Polygon[] = [];
  let angle = rng.range(-0.15, 0.25) * Math.PI;
  for (let count = rng.int(1, 3); count > 0 && angle < 1.15 * Math.PI; count -= 1) {
    const radius = rng.range(6, 9);
    const distance = greenRadius + radius * 0.75;
    bunkers.push(blob(rng, { x: greenCentre.x + Math.cos(angle) * distance, y: greenCentre.y + Math.sin(angle) * distance }, radius, radius * rng.range(0.55, 0.8), angle + Math.PI / 2));
    angle += rng.range(0.25, 0.5) * Math.PI;
  }
  if (par > 3) {
    for (let count = rng.int(0, 2); count > 0; count -= 1) {
      const { point, normal } = at(rng.range(0.45, 0.8));
      const radius = rng.range(6, 10);
      const offset = rng.sign() * (halfWidth + radius * 0.6);
      bunkers.push(blob(rng, { x: point.x + normal.x * offset, y: point.y + normal.y * offset }, radius, radius * rng.range(0.6, 0.9), rng.range(0, Math.PI)));
    }
  }

  const water: Polygon[] = [];
  if (rng.chance(0.4)) {
    const { point, normal } = at(par === 3 ? rng.range(0.4, 0.6) : rng.range(0.35, 0.7));
    const radiusX = rng.range(16, 26);
    // On a par 3 the pond lies beside the line of play, never across it: at least its own half-width away, at its
    // widest wobble, and a little more. The larger of the two keeps the draws, and so every other hole, as they were.
    const offset = rng.sign() * (par === 3 ? Math.max(rng.range(22, 35), radiusX * BLOB_REACH + POND_CLEAR_M) : halfWidth + radiusX + rng.range(4, 12));
    water.push(blob(rng, { x: point.x + normal.x * offset, y: point.y + normal.y * offset }, radiusX, rng.range(24, 42), Math.atan2(normal.y, normal.x)));
  }

  return {
    number,
    par,
    yards: Math.round(length * YARDS_PER_METRE),
    centreline,
    tees: [{ outer: [{ x: -4.5, y: -8 }, { x: 4.5, y: -8 }, { x: 4.5, y: 5 }, { x: -4.5, y: 5 }], holes: [] }],
    fairways: par === 3 ? [] : [fairway(rng, centreline, length, halfWidth)],
    greens: [green],
    bunkers,
    water,
  };
}

function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = rng.int(0, index);
    [result[index], result[other]] = [result[other]!, result[index]!];
  }
  return result;
}

/** An invented course. The same name, hole count and seed always give the same holes. */
export function proceduralCourse(name: string, holeCount: number, seed: number): CourseModel {
  const layout = createRng(seed);
  const pars = Array.from({ length: Math.ceil(holeCount / 9) }, () => shuffled(NINES[layout.int(0, NINES.length - 1)]!, layout)).flat().slice(0, holeCount);
  return {
    name,
    separate: true,
    // Each hole draws from its own stream, so one hole's shape does not depend on how many numbers the others used.
    holes: pars.map((par, index) => proceduralHole(index + 1, par, createRng(seed * 1000 + index + 1))),
  };
}
