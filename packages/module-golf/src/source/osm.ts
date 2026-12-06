import { circle, ringCentroid, type Point2D, type Polygon } from "@ornaments/core";
import type { CourseModel, HoleModel } from "../model.ts";

export const OSM_ATTRIBUTION = "Course layout © OpenStreetMap contributors, available under the Open Database License (openstreetmap.org/copyright).";

/** Thrown for a course that is mapped only as an outline, which is common. */
export const NO_HOLES_MESSAGE = "OpenStreetMap has no hole-by-hole layout for this course yet. Try another course, or use an invented one.";

const YARDS_PER_METRE = 1.0936;
const MAX_HOLES = 36;
/** How far a feature's centre may be from a hole and still belong to it, in metres. */
const REACH_M = { green: 60, tee: 60, other: 80 };
/** A green drawn where OpenStreetMap has a hole but no green mapped. */
const STAND_IN_GREEN_RADIUS_M = 10;

interface LatLon {
  lat: number;
  lon: number;
}

/** The parts of an Overpass `out geom` element this parser reads. Everything is optional: the data is not ours. */
interface OverpassElement {
  type?: string;
  tags?: Record<string, string>;
  geometry?: LatLon[];
  members?: { role?: string; geometry?: LatLon[] }[];
}

type FeatureKind = "tees" | "fairways" | "greens" | "bunkers" | "water";
const FEATURE_KINDS: Record<string, FeatureKind> = {
  tee: "tees",
  fairway: "fairways",
  green: "greens",
  bunker: "bunkers",
  water_hazard: "water",
  lateral_water_hazard: "water",
};

const isLatLon = (value: unknown): value is LatLon => typeof value === "object" && value !== null && Number.isFinite((value as LatLon).lat) && Number.isFinite((value as LatLon).lon);
const line = (geometry: unknown): LatLon[] => (Array.isArray(geometry) ? geometry.filter(isLatLon) : []);

/** A closed way as a ring without its repeated last point, or nothing if the way is open or degenerate. */
function ring(points: Point2D[]): Point2D[] | undefined {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || points.length < 4 || first.x !== last.x || first.y !== last.y) return undefined;
  return points.slice(0, -1);
}

function distanceToSegment(point: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

const distanceToLine = (point: Point2D, path: Point2D[]) => Math.min(...path.slice(1).map((to, index) => distanceToSegment(point, path[index]!, to)));
const lineLength = (path: Point2D[]) => path.slice(1).reduce((sum, to, index) => sum + Math.hypot(to.x - path[index]!.x, to.y - path[index]!.y), 0);

function parFor(tag: string | undefined, lengthM: number): HoleModel["par"] {
  const tagged = Number.parseInt(tag ?? "", 10);
  if (tagged === 3 || tagged === 4 || tagged === 5) return tagged;
  if (tagged > 5) return 5;
  return lengthM < 230 ? 3 : lengthM < 430 ? 4 : 5;
}

/**
 * Builds a course from an Overpass response holding a course's `golf=*`
 * features with geometry. OpenStreetMap maps a hole as a line from tee to
 * green (`golf=hole`, with `ref` and `par`) and the tee, fairway, green and
 * hazards as separate areas with no link to their hole, so each area is given
 * to the hole it lies nearest.
 *
 * Throws when the course has no holes mapped, which is common: many courses
 * are only an outline.
 */
export function parseOsmCourse(raw: unknown, fallbackName: string): CourseModel {
  const source = typeof raw === "object" && raw !== null ? (raw as { elements?: unknown }).elements : undefined;
  const elements = (Array.isArray(source) ? source : []).filter((element): element is OverpassElement => typeof element === "object" && element !== null);

  const holeWays = elements.filter((element) => element.tags?.golf === "hole" && line(element.geometry).length >= 2).slice(0, MAX_HOLES);
  if (!holeWays.length) throw new Error(NO_HOLES_MESSAGE);

  // A course is small enough for a flat projection about its own centre: metres east and north.
  const anchor = holeWays.flatMap((way) => line(way.geometry));
  const lat0 = anchor.reduce((sum, point) => sum + point.lat, 0) / anchor.length;
  const lon0 = anchor.reduce((sum, point) => sum + point.lon, 0) / anchor.length;
  const metresPerDegreeLon = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const project = (point: LatLon): Point2D => ({ x: (point.lon - lon0) * metresPerDegreeLon, y: (point.lat - lat0) * 110_540 });

  const drafts = holeWays.map((way) => {
    const centreline = line(way.geometry).map(project);
    const lengthM = lineLength(centreline);
    const ref = Number.parseInt(way.tags?.ref ?? "", 10);
    return {
      ref: Number.isInteger(ref) && ref >= 1 && ref <= 99 ? ref : undefined,
      hole: { number: 0, par: parFor(way.tags?.par, lengthM), yards: Math.round(lengthM * YARDS_PER_METRE), centreline, tees: [], fairways: [], greens: [], bunkers: [], water: [] } as HoleModel,
    };
  });

  for (const element of elements) {
    const kind = FEATURE_KINDS[element.tags?.golf ?? ""];
    if (!kind) continue;
    // A multipolygon's outer rings; islands (inner rings) are ignored, as are outers split across several ways.
    const outlines = element.type === "relation" ? (element.members ?? []).filter((member) => member.role === "outer").map((member) => member.geometry) : [element.geometry];
    for (const outline of outlines) {
      const outer = ring(line(outline).map(project));
      if (!outer) continue;
      const centre = ringCentroid(outer);
      const reach = kind === "greens" ? REACH_M.green : kind === "tees" ? REACH_M.tee : REACH_M.other;
      const distance = (hole: HoleModel) => {
        if (kind === "greens") return Math.hypot(centre.x - hole.centreline.at(-1)!.x, centre.y - hole.centreline.at(-1)!.y);
        if (kind === "tees") return Math.hypot(centre.x - hole.centreline[0]!.x, centre.y - hole.centreline[0]!.y);
        return distanceToLine(centre, hole.centreline);
      };
      const nearest = drafts.map((draft) => ({ hole: draft.hole, distance: distance(draft.hole) })).sort((a, b) => a.distance - b.distance)[0];
      if (nearest && nearest.distance <= reach) nearest.hole[kind].push({ outer, holes: [] } satisfies Polygon);
    }
  }

  // Numbered holes keep their number; a repeated or missing number takes the next free one.
  const taken = new Set<number>();
  const numbered = drafts.filter((draft) => draft.ref !== undefined && !taken.has(draft.ref) && taken.add(draft.ref));
  for (const draft of numbered) draft.hole.number = draft.ref!;
  let next = 1;
  for (const draft of drafts.filter((candidate) => !numbered.includes(candidate))) {
    while (taken.has(next)) next += 1;
    taken.add(next);
    draft.hole.number = next;
  }

  for (const { hole } of drafts) {
    if (!hole.greens.length) hole.greens.push({ outer: circle(hole.centreline.at(-1)!, STAND_IN_GREEN_RADIUS_M, 32), holes: [] });
  }

  const named = elements.find((element) => element.tags?.leisure === "golf_course" && element.tags.name)?.tags?.name;
  return {
    name: named ?? fallbackName,
    holes: drafts.map((draft) => draft.hole).sort((a, b) => a.number - b.number),
    attribution: OSM_ATTRIBUTION,
  };
}
