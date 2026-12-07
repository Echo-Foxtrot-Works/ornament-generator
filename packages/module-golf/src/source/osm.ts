import { circle, clipLines, clipPolygons, formatMessage, pointInPolygons, ringCentroid, solid, strokeLines, type Point2D, type Polygon } from "@ornaments/core";
import type { CourseModel, HoleModel } from "../model.ts";

export const OSM_ATTRIBUTION = "Course layout © OpenStreetMap contributors, available under the Open Database License (openstreetmap.org/copyright).";

/** Thrown for a course that is mapped only as an outline, which is common. */
export const NO_HOLES_MESSAGE = "OpenStreetMap has no hole-by-hole layout for this course yet. Try another course, or use an invented one.";

/** `CourseModel.notice` for a club with more holes than a set holds, before its numbers are filled in. */
export const HOLES_LEFT_OUT_MESSAGE = "This club has {count} holes mapped; the first {shown} are shown.";

const YARDS_PER_METRE = 1.0936;
const MAX_HOLES = 36;
/** Past a full round, holes come in nines: 27 or 36. */
const ROUND = 18;
const NINE = 9;
/**
 * How far a feature may be from a hole and still belong to it, in metres. A
 * tee is measured from its centre to the start of the hole's line, a green
 * from its outline to the end, a fairway or a patch of rough from its outline
 * to the line, and a hazard from its centre to the line.
 */
const REACH_M = { green: 60, tee: 60, other: 80 };
/**
 * A green or fairway goes to the nearest hole. It goes to another hole as well
 * only when that hole plainly uses it: its line ends on the green or at its
 * edge, or runs through or along the fairway. Double greens and shared
 * fairways are common on links courses; a neighbour's green 50 m away is not shared.
 */
const SHARED_REACH_M = { green: 15, fairway: 10 };
/** Half the width of the band a hole takes from a fairway it shares: a generous single fairway. */
const SHARED_FAIRWAY_HALF_WIDTH_M = 30;
/**
 * Half the width of the band a hole takes from the rough mapped round it. A
 * hole's own rough is narrower and comes through whole; a course that maps
 * all its rough as one area gives each hole the strip beside it, not the course.
 */
const ROUGH_HALF_WIDTH_M = 60;
/**
 * A tee further up the hole than `REACH_M.tee`, a forward tee, still belongs
 * to it when it stands this near the hole's line, in its first half: the next
 * hole's tees stand beside the green, at the other end.
 */
const FORWARD_TEE_M = 25;
const FORWARD_TEE_SHARE = 0.5;
/** A hole is given the cart paths within this of its line, and the woods and single trees within this. */
const PATH_REACH_M = 45;
const WOODS_REACH_M = 300;
/**
 * A course counts as having its trees mapped when it has a wood, or this many
 * single trees a hole. A handful of specimen trees says nothing about the rest.
 */
const TREES_A_HOLE = 5;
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
  /** A node's own position. */
  lat?: number;
  lon?: number;
  geometry?: LatLon[];
  members?: { role?: string; geometry?: LatLon[] }[];
}

type FeatureKind = "tees" | "fairways" | "greens" | "bunkers" | "water" | "rough";
const FEATURE_KINDS: Record<string, FeatureKind> = {
  tee: "tees",
  fairway: "fairways",
  green: "greens",
  bunker: "bunkers",
  rough: "rough",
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

/**
 * The ways of a multipolygon's outline, joined end to end into closed rings.
 * A large area is usually mapped as several ways that only close together, in
 * no particular order or direction, so each way alone is not a ring.
 */
function joined(ways: Point2D[][]): Point2D[][] {
  const same = (a: Point2D, b: Point2D) => a.x === b.x && a.y === b.y;
  const open = ways.filter((way) => way.length >= 2);
  const rings: Point2D[][] = [];
  while (open.length) {
    let path = open.shift()!;
    // Keep adding whichever remaining way starts or ends where the path ends, until it closes or nothing fits.
    for (let grown = true; grown && !same(path[0]!, path.at(-1)!); ) {
      grown = false;
      for (const [index, way] of open.entries()) {
        const end = path.at(-1)!;
        const next = same(way[0]!, end) ? way : same(way.at(-1)!, end) ? [...way].reverse() : undefined;
        if (!next) continue;
        path = [...path, ...next.slice(1)];
        open.splice(index, 1);
        grown = true;
        break;
      }
    }
    rings.push(path);
  }
  return rings;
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
const between = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * How far a point stands from the first part of a line, the part up to `share`
 * of its length: the distance to the nearest point of that part.
 */
function distanceToStart(point: Point2D, path: Point2D[], share: number): number {
  let left = lineLength(path) * share;
  let nearest = Infinity;
  for (let index = 1; index < path.length && left > 0; index += 1) {
    const from = path[index - 1]!;
    const to = path[index]!;
    const length = between(from, to);
    const part = Math.min(1, length === 0 ? 1 : left / length);
    nearest = Math.min(nearest, distanceToSegment(point, from, { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }));
    left -= length;
  }
  return nearest;
}
const closed = (outer: Point2D[]) => [...outer, outer[0]!];

/** How far a point is from an area: nothing when it is inside. */
const distanceToArea = (point: Point2D, outer: Point2D[]) => (pointInPolygons(point, [solid(outer)]) ? 0 : distanceToLine(point, closed(outer)));

function segmentsCross(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const side = (p: Point2D, q: Point2D, r: Point2D) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
}

/**
 * How far an area's outline is from a line: nothing when the line runs through
 * it. Measured from the outline, not the centre: the centre of a curved
 * fairway lies far from the straight line a dogleg is often mapped as, and
 * may be nearer the hole next door.
 */
function areaToLine(outer: Point2D[], path: Point2D[]): number {
  const edge = closed(outer);
  if (path.some((point) => pointInPolygons(point, [solid(outer)]))) return 0;
  if (path.slice(1).some((to, index) => edge.slice(1).some((corner, at) => segmentsCross(path[index]!, to, edge[at]!, corner)))) return 0;
  return Math.min(...outer.map((corner) => distanceToLine(corner, path)), ...path.map((point) => distanceToLine(point, edge)));
}

/** Longitude differences cross ±180° the short way round, so a course on the antimeridian stays one course. */
const wrapDegrees = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;

function parFor(tag: string | undefined, lengthM: number): HoleModel["par"] {
  const tagged = Number.parseInt(tag ?? "", 10);
  if (tagged === 3 || tagged === 4 || tagged === 5) return tagged;
  if (tagged > 5) return 5;
  return lengthM < 230 ? 3 : lengthM < 430 ? 4 : 5;
}

interface Draft {
  ref: number | undefined;
  hole: HoleModel;
}

interface Area {
  kind: FeatureKind;
  outer: Point2D[];
  centre: Point2D;
}

const teeOf = (draft: Draft) => draft.hole.centreline[0]!;
const pinOf = (draft: Draft) => draft.hole.centreline.at(-1)!;
/** West to east, then south to north. */
const byPosition = (a: Point2D, b: Point2D) => a.x - b.x || a.y - b.y;

/**
 * Turns a hole's line round when it was drawn from green to tee. OpenStreetMap
 * asks for tee to green, but nothing enforces it, and a line the wrong way
 * round would match neither its tee nor its green and be built upside down.
 * A tee nearer the end than any tee is to the start, or a green nearer the
 * start than any green is to the end, says so, unless the other kind disagrees:
 * the next hole's tee often stands beside this hole's green.
 */
function faceTheGreen(draft: Draft, areas: Area[]): void {
  const nearest = (kind: FeatureKind, point: Point2D, reach: number) => {
    const distances = areas.filter((area) => area.kind === kind).map((area) => (kind === "greens" ? distanceToArea(point, area.outer) : between(point, area.centre)));
    return Math.min(Infinity, ...distances.filter((distance) => distance <= reach));
  };
  const tee = { start: nearest("tees", teeOf(draft), REACH_M.tee), end: nearest("tees", pinOf(draft), REACH_M.tee) };
  const green = { start: nearest("greens", teeOf(draft), REACH_M.green), end: nearest("greens", pinOf(draft), REACH_M.green) };
  const backwards = tee.end < tee.start || green.start < green.end;
  const forwards = tee.start < tee.end || green.end < green.start;
  if (backwards && !forwards) draft.hole.centreline.reverse();
}

/**
 * Numbers the holes from their `ref` tags, the same way whatever order the
 * elements arrived in: Overpass and the fallback source list them differently.
 *
 * A club with 27 holes tags three loops 1 to 9 each. Holes that share numbers
 * are sorted into loops by walking the course: after each hole comes the hole
 * with the next number whose tee is nearest its green. The longest loop is
 * numbered first, loops of equal length from west to east then south to north
 * by their first tee, and each loop carries on where the one before stopped:
 * 1 to 9, 10 to 18, 19 to 27. A course whose numbers do not repeat is one loop
 * and keeps them. Holes with no number take the lowest free ones, west to east.
 */
function numberHoles(drafts: Draft[]): void {
  const ordered = [...drafts].sort((a, b) => byPosition(teeOf(a), teeOf(b)) || byPosition(pinOf(a), pinOf(b)) || (a.ref ?? 0) - (b.ref ?? 0) || a.hole.par - b.hole.par);
  const refs = [...new Set(ordered.flatMap((draft) => draft.ref ?? []))].sort((a, b) => a - b);
  const loops: Draft[][] = [];
  for (const ref of refs) {
    const holes = ordered.filter((draft) => draft.ref === ref);
    const steps = loops.flatMap((loop) => holes.map((hole) => ({ loop, hole, walk: between(pinOf(loop.at(-1)!), teeOf(hole)) }))).sort((a, b) => a.walk - b.walk);
    const extended = new Set<Draft[]>();
    const placed = new Set<Draft>();
    for (const { loop, hole } of steps) {
      if (extended.has(loop) || placed.has(hole)) continue;
      loop.push(hole);
      extended.add(loop);
      placed.add(hole);
    }
    for (const hole of holes) if (!placed.has(hole)) loops.push([hole]);
  }
  loops.sort((a, b) => b.length - a.length || byPosition(teeOf(a[0]!), teeOf(b[0]!)));

  const taken = new Set<number>();
  let before = 0;
  for (const loop of loops) {
    for (const draft of loop) {
      draft.hole.number = before + draft.ref!;
      taken.add(draft.hole.number);
    }
    before += loop.at(-1)!.ref!;
  }
  let next = 1;
  for (const draft of ordered.filter((candidate) => candidate.ref === undefined)) {
    while (taken.has(next)) next += 1;
    taken.add(next);
    draft.hole.number = next;
  }
}

/**
 * Builds a course from an Overpass response holding a course's `golf=*`
 * features with geometry. OpenStreetMap maps a hole as a line from tee to
 * green (`golf=hole`, with `ref` and `par`) and the tee, fairway, green and
 * hazards as separate areas with no link to their hole, so each area is given
 * to the hole it lies nearest. A green or fairway that two holes plainly share
 * goes to both.
 *
 * The result does not depend on the order of the elements. A club with more
 * holes than a set holds is cut to the first ones by number, and says so in `notice`.
 *
 * Throws when the course has no holes mapped, which is common: many courses
 * are only an outline.
 */
export function parseOsmCourse(raw: unknown, fallbackName: string): CourseModel {
  const source = typeof raw === "object" && raw !== null ? (raw as { elements?: unknown }).elements : undefined;
  const elements = (Array.isArray(source) ? source : []).filter((element): element is OverpassElement => typeof element === "object" && element !== null);

  // Sorted by where they are before anything is computed from them, so that sums and ties come out the same in any order.
  const asMapped = (a: LatLon[], b: LatLon[]) => a[0]!.lon - b[0]!.lon || a[0]!.lat - b[0]!.lat || a.at(-1)!.lon - b.at(-1)!.lon || a.at(-1)!.lat - b.at(-1)!.lat || a.length - b.length;
  const holeWays = elements
    .filter((element) => element.tags?.golf === "hole")
    .map((element) => ({ tags: element.tags ?? {}, points: line(element.geometry) }))
    .filter((way) => way.points.length >= 2)
    .sort((a, b) => asMapped(a.points, b.points));
  if (!holeWays.length) throw new Error(NO_HOLES_MESSAGE);

  // A course is small enough for a flat projection about its own centre: metres east and north.
  const anchor = holeWays.flatMap((way) => way.points);
  const lat0 = anchor.reduce((sum, point) => sum + point.lat, 0) / anchor.length;
  // Averaged as differences from one point: the plain mean of 179.9° and -179.9° is 0°, half a world away.
  const lon0 = anchor[0]!.lon + anchor.reduce((sum, point) => sum + wrapDegrees(point.lon - anchor[0]!.lon), 0) / anchor.length;
  const metresPerDegreeLon = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const project = (point: LatLon): Point2D => ({ x: wrapDegrees(point.lon - lon0) * metresPerDegreeLon, y: (point.lat - lat0) * 110_540 });

  const drafts = holeWays.map((way): Draft => {
    const centreline = way.points.map(project);
    const lengthM = lineLength(centreline);
    const ref = Number.parseInt(way.tags.ref ?? "", 10);
    return {
      ref: Number.isInteger(ref) && ref >= 1 && ref <= 99 ? ref : undefined,
      hole: { number: 0, par: parFor(way.tags.par, lengthM), yards: Math.round(lengthM * YARDS_PER_METRE), centreline, tees: [], fairways: [], greens: [], bunkers: [], water: [], rough: [] },
    };
  });

  const areas: Area[] = [];
  for (const element of elements) {
    const kind = FEATURE_KINDS[element.tags?.golf ?? ""];
    if (!kind) continue;
    // A multipolygon's outer rings; islands (inner rings) are ignored, as are outers split across several ways.
    // A multipolygon's outer rings. Islands (inner rings) are ignored: at ornament scale they are specks.
    const outlines = element.type === "relation" ? joined((element.members ?? []).filter((member) => member.role !== "inner").map((member) => line(member.geometry).map(project))) : [line(element.geometry).map(project)];
    for (const outline of outlines) {
      const outer = ring(outline);
      if (outer) areas.push({ kind, outer, centre: ringCentroid(outer) });
    }
  }
  areas.sort((a, b) => byPosition(a.centre, b.centre) || a.kind.localeCompare(b.kind) || a.outer.length - b.outer.length);

  for (const draft of drafts) faceTheGreen(draft, areas);

  /** Each draft's distance to an area, and the nearest of them. */
  const measure = (area: Area, distance: (draft: Draft) => number) => {
    const distances = drafts.map((draft) => ({ draft, distance: distance(draft) }));
    return { distances, nearest: [...distances].sort((a, b) => a.distance - b.distance)[0]! };
  };
  const polygon = (area: Area): Polygon => ({ outer: area.outer, holes: [] });

  // One green a hole, the one nearest the end of its line: a practice green 40 m beyond the real one is not a second green.
  const greenFor = new Map<Draft, { area: Area; distance: number }>();
  for (const area of areas) {
    if (area.kind === "greens") {
      const { distances, nearest } = measure(area, (draft) => distanceToArea(pinOf(draft), area.outer));
      for (const { draft, distance } of distances) {
        const belongs = distance <= REACH_M.green && (draft === nearest.draft || distance <= SHARED_REACH_M.green);
        const held = greenFor.get(draft);
        if (belongs && (!held || distance < held.distance || (distance === held.distance && between(area.centre, pinOf(draft)) < between(held.area.centre, pinOf(draft))))) greenFor.set(draft, { area, distance });
      }
    } else if (area.kind === "fairways") {
      const { distances, nearest } = measure(area, (draft) => areaToLine(area.outer, draft.hole.centreline));
      const players = distances.filter(({ draft, distance }) => (draft === nearest.draft && distance <= REACH_M.other) || distance <= SHARED_REACH_M.fairway).map(({ draft }) => draft);
      for (const draft of players) {
        // A fairway several holes play over is one field, often the width of two holes and the length
        // of three. Each hole takes the band of it along its own line; the whole field would dwarf the hole.
        if (players.length > 1) draft.hole.fairways.push(...clipPolygons([polygon(area)], strokeLines([draft.hole.centreline], SHARED_FAIRWAY_HALF_WIDTH_M), "intersection"));
        else draft.hole.fairways.push(polygon(area));
      }
    } else if (area.kind === "rough") {
      // Given like a fairway: to the nearest hole, and to any other that plays through it or along its edge.
      const { distances, nearest } = measure(area, (draft) => areaToLine(area.outer, draft.hole.centreline));
      for (const { draft, distance } of distances) {
        if ((draft === nearest.draft && distance <= REACH_M.other) || distance <= SHARED_REACH_M.fairway) (draft.hole.rough ??= []).push(...clipPolygons([polygon(area)], strokeLines([draft.hole.centreline], ROUGH_HALF_WIDTH_M), "intersection"));
      }
    } else if (area.kind === "tees") {
      // The tees at the start of a hole's line are its own. One further up, a forward tee, goes to the hole
      // whose line it stands on. In that order: the back tee of the hole next door may stand near this line too.
      const back = measure(area, (draft) => between(area.centre, teeOf(draft))).nearest;
      const forward = measure(area, (draft) => distanceToStart(area.centre, draft.hole.centreline, FORWARD_TEE_SHARE)).nearest;
      if (back.distance <= REACH_M.tee) back.draft.hole.tees.push(polygon(area));
      else if (forward.distance <= FORWARD_TEE_M) forward.draft.hole.tees.push(polygon(area));
    } else {
      const { nearest } = measure(area, (draft) => distanceToLine(area.centre, draft.hole.centreline));
      if (nearest.distance <= REACH_M.other) nearest.draft.hole[area.kind].push(polygon(area));
    }
  }
  // Cart paths: each hole takes the stretch of every path that runs beside it.
  const cartPaths = elements
    .filter((element) => element.tags?.golf === "cartpath" || element.tags?.golf === "path")
    .map((element) => line(element.geometry))
    .filter((points) => points.length >= 2)
    .sort(asMapped)
    .map((points) => points.map(project));
  // Woods and single trees are not golf features, and an older answer from the course API has none.
  const wooded = (tags: Record<string, string> | undefined) => tags?.natural === "wood" || tags?.landuse === "forest";
  const woods = elements
    .filter((element) => wooded(element.tags))
    .flatMap((element) => (element.type === "relation" ? joined((element.members ?? []).filter((member) => member.role !== "inner").map((member) => line(member.geometry).map(project))) : [line(element.geometry).map(project)]))
    .flatMap((outline): Polygon[] => {
      const outer = ring(outline);
      return outer ? [{ outer, holes: [] }] : [];
    });
  const single = elements
    .filter((element) => element.type === "node" && element.tags?.natural === "tree" && isLatLon(element))
    .map((element) => project(element as LatLon))
    .sort(byPosition);
  const treesMapped = woods.length > 0 || single.length >= TREES_A_HOLE * drafts.length;
  for (const draft of drafts) {
    const beside = (reach: number) => strokeLines([draft.hole.centreline], reach);
    draft.hole.paths = clipLines(cartPaths, beside(PATH_REACH_M));
    if (!treesMapped) continue;
    draft.hole.woods = clipPolygons(woods, beside(WOODS_REACH_M), "intersection");
    draft.hole.trees = single.filter((tree) => distanceToLine(tree, draft.hole.centreline) <= WOODS_REACH_M);
  }

  for (const draft of drafts) {
    const green = greenFor.get(draft);
    draft.hole.greens.push(green ? polygon(green.area) : { outer: circle(pinOf(draft), STAND_IN_GREEN_RADIUS_M, 32), holes: [] });
  }

  numberHoles(drafts);
  const holes = drafts.map((draft) => draft.hole).sort((a, b) => a.number - b.number);
  // A club maps a nineteenth hole now and then: a bye hole to settle a bet, or a practice hole, given the
  // next number and often no par. It is no part of the round, and with it a card adds up ten holes going out.
  // So past eighteen only whole nines count: 19 to 26 holes are a course of 18, 28 to 35 one of 27.
  const whole = holes.length > ROUND ? Math.floor(holes.length / NINE) * NINE : holes.length;
  const shown = holes.slice(0, Math.min(MAX_HOLES, whole));

  const named = elements.find((element) => element.tags?.leisure === "golf_course" && element.tags.name)?.tags?.name;
  return {
    name: named ?? fallbackName,
    holes: shown,
    attribution: OSM_ATTRIBUTION,
    ...(shown.length < holes.length ? { notice: formatMessage(HOLES_LEFT_OUT_MESSAGE, { count: holes.length, shown: shown.length }) } : {}),
  };
}
