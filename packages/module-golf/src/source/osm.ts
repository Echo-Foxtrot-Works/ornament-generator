import { circle, clipLines, clipPolygons, formatMessage, pointInPolygons, polygonArea, ringCentroid, solid, strokeLines, type Point2D, type Polygon } from "@ornaments/core";
import type { CourseModel, HoleModel } from "../model.ts";

export const OSM_ATTRIBUTION = "Course layout © OpenStreetMap contributors, available under the Open Database License (openstreetmap.org/copyright).";

/** Thrown for a course that is mapped only as an outline, which is common. */
export const NO_HOLES_MESSAGE = "OpenStreetMap has no hole-by-hole layout for this course yet. Try another course, or use an invented one.";

/** `CourseModel.notice` for a club with more holes than a set holds, before its numbers are filled in. */
export const HOLES_LEFT_OUT_MESSAGE = "This club has {count} holes mapped; the first {shown} are shown.";

/**
 * `CourseModel.notice` for a course mapped without hole lines or numbers,
 * whose holes were numbered by walking from each green to the nearest tee.
 */
export const NUMBERS_INFERRED_MESSAGE = "OpenStreetMap has no hole numbers for this course, so they were worked out from where its tees and greens lie. They may not match the scorecard.";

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
/**
 * For a course mapped without hole lines, whose holes are worked out from its
 * tees and greens. Tees whose outlines lie this close are one hole's: the
 * back, middle and forward tees stand in a row a few paces apart.
 */
const TEE_GAP_M = 40;
/**
 * The largest area that is still a tee to play a hole from, in square metres.
 * Anything bigger is the tee line of a driving range, which is mapped the same
 * way and would join the tees of the holes on either side of it into one.
 */
const LARGEST_TEE_M2 = 1200;
/**
 * How long such a hole may be, from its tees to the middle of its green. The
 * shortest is longer than the walk from a green to the next tee, which is what
 * a shorter pair almost always is. A hole no longer than `par3` has no
 * fairway to speak of: so a fairway looks first for tees and a green further
 * apart than that, and on a course that maps fairways, tees and a green with
 * none between them are a hole only if they are no further apart.
 */
const INFERRED_LENGTH_M = { min: 60, max: 650, par3: 270 };
/** How far a fairway may be from the green it runs up to and from the tees that play onto it, outline to centre. */
const FAIRWAY_REACH_M = { green: 80, tee: 300 };
/** How far beyond the tees or the green a fairway may reach and still lie between them. */
const FAIRWAY_OVERRUN_M = 30;
/** How far to the side of the straight line from tees to green a fairway may swing, as a share of that line's length. */
const DOGLEG_SWING = 0.6;
/**
 * Which tees with no green of their own a hole takes for its own, by where they stand from its back tee:
 * no further `behind` it, and no further to the side than `aside` plus `spread` of that; or within
 * `ahead` of the first half of its line.
 */
const TEE_ROW_M = { behind: 100, aside: 40, spread: 0.4, ahead: 40 };
/** How far the middle of a hole's second fairway may lie from the line drawn through its first and still bend it. */
const SECOND_FAIRWAY_REACH_M = 40;
/** How much longer than the straight line from tee to green a hole's line may be: a sharp dogleg adds a quarter. */
const LONGEST_DETOUR = 1.3;
/** A flag (`golf=pin`) this close to a green is that green's; its `ref` is the hole's number. */
const PIN_REACH_M = 5;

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
  /** The hole's number, where the area carries one. Tees and greens often do. */
  ref: number | undefined;
}

/** A hole number from a `ref` tag, or nothing if it is not one. */
function refOf(tag: string | undefined): number | undefined {
  const ref = Number.parseInt(tag ?? "", 10);
  return Number.isInteger(ref) && ref >= 1 && ref <= 99 ? ref : undefined;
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
 * and keeps them. Holes with no number take the lowest free ones, west to east,
 * or in the order of `walk` where one is given.
 */
function numberHoles(drafts: Draft[], walk?: Draft[]): void {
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
  for (const draft of (walk ?? ordered).filter((candidate) => candidate.ref === undefined)) {
    while (taken.has(next)) next += 1;
    taken.add(next);
    draft.hole.number = next;
  }
}

/** The tees of one hole: its back, middle and forward tees. */
interface TeeGroup {
  tees: Area[];
  centre: Point2D;
  ref: number | undefined;
}

/**
 * Sorts tees into holes: tees a few paces apart are the same hole's, unless
 * they are tagged with different hole numbers.
 */
function teeGroups(tees: Area[]): TeeGroup[] {
  const root = tees.map((_, index) => index);
  // The number each group has so far, kept at its root: a tee with no number must not join two holes' tees into one.
  const refs = tees.map((tee) => tee.ref);
  const find = (index: number): number => (root[index] === index ? index : find(root[index]!));
  for (const [index, tee] of tees.entries()) {
    for (let other = index + 1; other < tees.length; other += 1) {
      const [low, high] = [find(index), find(other)].sort((a, b) => a - b) as [number, number];
      if (low === high || (refs[low] !== undefined && refs[high] !== undefined && refs[low] !== refs[high])) continue;
      if (areaToLine(tee.outer, closed(tees[other]!.outer)) > TEE_GAP_M) continue;
      root[high] = low;
      refs[low] ??= refs[high];
    }
  }
  return tees.flatMap((_, index): TeeGroup[] => {
    if (find(index) !== index) return [];
    const members = tees.filter((__, member) => find(member) === index);
    const centre = { x: members.reduce((sum, tee) => sum + tee.centre.x, 0) / members.length, y: members.reduce((sum, tee) => sum + tee.centre.y, 0) / members.length };
    return [{ tees: members, centre, ref: refs[index] }];
  });
}

/**
 * Whether a fairway lies between a hole's tees and its green: no further back
 * than the tees or on than the green, measured along the line from one to the
 * other, and no further to the side than a dogleg swings. The fairway of the
 * hole next door fails the second test: it runs off sideways.
 */
function liesBetween(fairway: Area, from: Point2D, to: Point2D): boolean {
  const length = between(from, to);
  const along = fairway.outer.map((corner) => ((corner.x - from.x) * (to.x - from.x) + (corner.y - from.y) * (to.y - from.y)) / length);
  const aside = fairway.outer.map((corner) => Math.abs((corner.x - from.x) * (to.y - from.y) - (corner.y - from.y) * (to.x - from.x)) / length);
  return Math.min(...along) >= -FAIRWAY_OVERRUN_M && Math.max(...along) <= length + FAIRWAY_OVERRUN_M && Math.max(...aside) <= length * DOGLEG_SWING;
}

/**
 * The holes of a course mapped without hole lines, worked out from its tees,
 * greens and fairways. Each green is paired with the tees of one hole:
 *
 * 1. by number, where exactly one green carries a `ref` and tees carry the
 *    same one (a green takes the `ref` of a flag standing on it before its
 *    own), and a fairway with that `ref` is theirs; where most of the
 *    greens are numbered, one that is not is a practice green and no hole;
 * 2. then by the fairway between them: of the greens a fairway runs up to and
 *    the tees that play onto it, the pair nearest its two ends, the biggest
 *    fairway choosing first, and a pair a full hole apart before a shorter;
 * 3. then, for what is left, the nearest tees and green that are a hole's
 *    length apart: the par threes, which have no fairway, and every hole of
 *    a course that maps none. This is a guess: a tee may lie nearer the
 *    green of the hole next door than its own. On a course that maps
 *    fairways it is kept to par-three length, since a longer pair with no
 *    fairway between is more often two strangers than a hole.
 *
 * A hole's line runs from its back tee through the middle of each fairway to
 * the middle of the green. Tees and greens that find no partner are left out:
 * a practice green has no tee. `areas` must already be sorted by position.
 *
 * Between the second step and the third, and again after it, tees left
 * without a green join the hole they stand behind or on (see `adoptTees`), so
 * that a hole starts at its back tee and a forward tee is not taken for a
 * hole of its own.
 *
 * Returns the holes, which of them each tee belongs to, and the holes in the
 * order they are walked: after each green, the nearest tee not yet played,
 * starting from the clubhouse where one is mapped and otherwise from the tee
 * that lies farthest from every other hole's green, the one nobody walks to;
 * then mended so that no run of holes could be played elsewhere in the round
 * for less walking.
 */
function inferHoles(areas: Area[], pins: { point: Point2D; ref: number }[], clubhouses: Point2D[]): { drafts: Draft[]; teeOwners: Map<Area, Draft>; walk: Draft[] } {
  const greens = areas.filter((area) => area.kind === "greens");
  const fairways = areas.filter((area) => area.kind === "fairways");
  let groups = teeGroups(areas.filter((area) => area.kind === "tees" && polygonArea([solid(area.outer)]) <= LARGEST_TEE_M2));
  const greenRef = new Map<Area, number | undefined>();
  for (const green of greens) {
    const flags = pins.map((pin) => ({ ref: pin.ref, distance: distanceToArea(pin.point, green.outer) })).filter((flag) => flag.distance <= PIN_REACH_M);
    greenRef.set(green, flags.sort((a, b) => a.distance - b.distance || a.ref - b.ref)[0]?.ref ?? green.ref);
  }

  const pairs: { group: TeeGroup; green: Area; fairways: Area[] }[] = [];
  const paired = new Set<TeeGroup | Area>();
  const pair = (group: TeeGroup, green: Area) => {
    pairs.push({ group, green, fairways: [] });
    paired.add(group).add(green);
  };
  const length = (group: TeeGroup, green: Area) => between(group.centre, green.centre);
  const playable = (group: TeeGroup, green: Area) => length(group, green) >= INFERRED_LENGTH_M.min && length(group, green) <= INFERRED_LENGTH_M.max;

  const numbered = greens.filter((green) => greenRef.get(green) !== undefined);
  for (const green of numbered) {
    const ref = greenRef.get(green);
    if (numbered.filter((other) => greenRef.get(other) === ref).length !== 1) continue;
    // Every tee with the one green's number is that hole's, the forward tee a hundred metres up the fairway too.
    const sharing = groups.filter((group) => group.ref === ref);
    if (!sharing.length) continue;
    const tees = sharing.flatMap((group) => group.tees);
    const group: TeeGroup = { tees, centre: { x: tees.reduce((sum, tee) => sum + tee.centre.x, 0) / tees.length, y: tees.reduce((sum, tee) => sum + tee.centre.y, 0) / tees.length }, ref };
    groups = [...groups.filter((other) => !sharing.includes(other)), group];
    if (playable(group, green)) pair(group, green);
  }
  // A course that numbers its greens numbers the ones that are holes: one without a number is for practice.
  const candidates = numbered.length * 2 > greens.length ? numbered : greens;

  const placed = new Set<Area>();
  for (const fairway of fairways) {
    const tagged = pairs.filter((hole) => fairway.ref !== undefined && hole.group.ref === fairway.ref);
    if (tagged.length !== 1) continue;
    tagged[0]!.fairways.push(fairway);
    placed.add(fairway);
  }
  // Likewise a course that numbers its fairways: one without a number may be the driving range, and shapes no hole's line.
  const unnumbered = fairways.filter((fairway) => fairway.ref === undefined);
  const sizes = new Map(fairways.map((fairway) => [fairway, polygonArea([solid(fairway.outer)])]));
  const links = (unnumbered.length * 2 < fairways.length ? [] : fairways)
    .filter((fairway) => !placed.has(fairway))
    .flatMap((fairway) =>
      candidates.flatMap((green) =>
        groups.flatMap((group) => {
          const toGreen = distanceToArea(green.centre, fairway.outer);
          const toTees = distanceToArea(group.centre, fairway.outer);
          const fits = toGreen <= FAIRWAY_REACH_M.green && toTees <= FAIRWAY_REACH_M.tee && playable(group, green) && liesBetween(fairway, group.centre, green.centre);
          return fits ? [{ fairway, green, group, size: sizes.get(fairway)!, short: length(group, green) <= INFERRED_LENGTH_M.par3, cost: toGreen + toTees }] : [];
        }),
      ),
    )
    // The biggest fairway first. A hole's main fairway lies between its own tees and green and no others; the
    // scrap of fairway before a green lies just as well between that green and the next hole's tee beside it,
    // which is why a fairway takes tees and a green a full hole apart before any that are a pitch apart.
    .sort((a, b) => b.size - a.size || Number(a.short) - Number(b.short) || a.cost - b.cost || byPosition(a.fairway.centre, b.fairway.centre) || byPosition(a.green.centre, b.green.centre) || byPosition(a.group.centre, b.group.centre));
  for (const { fairway, green, group } of links) {
    if (placed.has(fairway)) continue;
    if (!paired.has(group) && !paired.has(green)) pair(group, green);
    const hole = pairs.find((candidate) => candidate.group === group && candidate.green === green);
    if (!hole) continue;
    hole.fairways.push(fairway);
    placed.add(fairway);
  }

  /** A hole's line of play: from its back tee through its fairways to the middle of its green. */
  function lineOf({ group, green, fairways: played }: (typeof pairs)[number]): Point2D[] {
    // The back tee: holes are measured from it, and a mapped hole line starts there.
    const back = [...group.tees].sort((a, b) => between(b.centre, green.centre) - between(a.centre, green.centre))[0]!;
    const progress = (point: Point2D) => (point.x - back.centre.x) * (green.centre.x - back.centre.x) + (point.y - back.centre.y) * (green.centre.y - back.centre.y);
    // The line bends through the middle of each fairway, the biggest first, unless that sends it somewhere a
    // hole does not go: back past the tee or on past the green, far off the line a bigger fairway has already
    // drawn, or on a detour no dogleg makes. Such a fairway is the hole's all the same, or its neighbour's.
    let centreline = [back.centre, green.centre];
    for (const { centre } of [...played].sort((a, b) => sizes.get(b)! - sizes.get(a)!)) {
      if (progress(centre) <= 0 || progress(centre) >= progress(green.centre)) continue;
      if (centreline.length > 2 && distanceToLine(centre, centreline) > SECOND_FAIRWAY_REACH_M) continue;
      const bent = [...centreline, centre].sort((a, b) => progress(a) - progress(b));
      if (lineLength(bent) <= between(back.centre, green.centre) * LONGEST_DETOUR) centreline = bent;
    }
    return centreline;
  }

  /**
   * Gives tees that found no green to the hole they stand on. A fairway pairs with the tees nearest it, the
   * forward ones, and a long row of tees is several groups: the rest stand behind those, in line with the
   * hole, or a little way up it. Each one taken moves the hole's start back, so a row is taken tee by tee.
   * Numbered tees take no part: they say themselves whose they are.
   */
  function adoptTees(): void {
    for (let grown = true; grown; ) {
      grown = false;
      for (const group of groups) {
        if (paired.has(group)) continue;
        const takers = pairs.flatMap((hole) => {
          // Tees that carry the hole's number are all of its tees: whoever numbered them left this one out.
          if (group.ref !== undefined || hole.group.ref !== undefined) return [];
          const path = lineOf(hole);
          const [start, next] = path as [Point2D, Point2D];
          const along = ((group.centre.x - start.x) * (next.x - start.x) + (group.centre.y - start.y) * (next.y - start.y)) / between(start, next);
          const aside = Math.abs((group.centre.x - start.x) * (next.y - start.y) - (group.centre.y - start.y) * (next.x - start.x)) / between(start, next);
          const behind = along < 0 && -along <= TEE_ROW_M.behind && aside <= TEE_ROW_M.aside + -along * TEE_ROW_M.spread;
          const ahead = distanceToStart(group.centre, path, FORWARD_TEE_SHARE) <= TEE_ROW_M.ahead;
          return behind || ahead ? [{ hole, distance: between(group.centre, start) }] : [];
        });
        const taker = takers.sort((a, b) => a.distance - b.distance || byPosition(a.hole.green.centre, b.hole.green.centre))[0];
        if (!taker) continue;
        taker.hole.group.tees.push(...group.tees);
        paired.add(group);
        grown = true;
      }
    }
  }
  adoptTees();
  const longest = fairways.length ? INFERRED_LENGTH_M.par3 : INFERRED_LENGTH_M.max;
  const bare = groups
    .flatMap((group) => candidates.filter((green) => playable(group, green) && length(group, green) <= longest).map((green) => ({ group, green })))
    .sort((a, b) => length(a.group, a.green) - length(b.group, b.green) || byPosition(a.group.centre, b.group.centre) || byPosition(a.green.centre, b.green.centre));
  for (const { group, green } of bare) if (!paired.has(group) && !paired.has(green)) pair(group, green);
  adoptTees();

  const teeOwners = new Map<Area, Draft>();
  const drafts = pairs.map((hole): Draft => {
    const { group, green } = hole;
    const centreline = lineOf(hole);
    const lengthM = lineLength(centreline);
    const draft: Draft = {
      ref: greenRef.get(green) ?? group.ref,
      hole: { number: 0, par: parFor(undefined, lengthM), yards: Math.round(lengthM * YARDS_PER_METRE), centreline, tees: [], fairways: [], greens: [], bunkers: [], water: [], rough: [] },
    };
    for (const tee of group.tees) teeOwners.set(tee, draft);
    return draft;
  });

  const waiting = [...drafts].sort((a, b) => byPosition(teeOf(a), teeOf(b)) || byPosition(pinOf(a), pinOf(b)));
  /** Takes the hole whose tee scores lowest out of those still to be played. */
  const take = (score: (draft: Draft) => number) => waiting.splice(waiting.indexOf([...waiting].sort((a, b) => score(a) - score(b))[0]!), 1)[0]!;
  const walk: Draft[] = [];
  if (waiting.length) {
    const fromClubhouse = (draft: Draft) => Math.min(...clubhouses.map((clubhouse) => between(clubhouse, teeOf(draft))));
    const fromAnyGreen = (draft: Draft) => -Math.min(Infinity, ...drafts.filter((other) => other !== draft).map((other) => between(pinOf(other), teeOf(draft))));
    walk.push(take(clubhouses.length ? fromClubhouse : fromAnyGreen));
  }
  while (waiting.length) walk.push(take((draft) => between(pinOf(walk.at(-1)!), teeOf(draft))));

  // Taking the nearest tee each time strands the holes it passed over, and the round ends with a trek back
  // for them. So the order is then mended: any run of holes is moved to wherever in the round it shortens the
  // walking most, until no move shortens it. The first hole stays first, and a round ends back at the clubhouse.
  const walking = (order: Draft[]) => {
    const home = clubhouses.length ? Math.min(...clubhouses.map((clubhouse) => between(pinOf(order.at(-1)!), clubhouse))) : 0;
    return order.slice(1).reduce((sum, draft, index) => sum + between(pinOf(order[index]!), teeOf(draft)), home);
  };
  let round = walk;
  for (let mended = true; mended && round.length > 2; ) {
    mended = false;
    for (let from = 1; from < round.length && !mended; from += 1) {
      for (let count = 1; from + count <= round.length && !mended; count += 1) {
        const rest = [...round.slice(0, from), ...round.slice(from + count)];
        for (let to = 1; to <= rest.length && !mended; to += 1) {
          const moved = [...rest.slice(0, to), ...round.slice(from, from + count), ...rest.slice(to)];
          // By a clear margin, so that rounding cannot send two orders of the same length back and forth.
          if (walking(moved) < walking(round) - 1) {
            round = moved;
            mended = true;
          }
        }
      }
    }
  }
  return { drafts, teeOwners, walk: round };
}

/**
 * Builds a course from an Overpass response holding a course's `golf=*`
 * features with geometry. OpenStreetMap maps a hole as a line from tee to
 * green (`golf=hole`, with `ref` and `par`) and the tee, fairway, green and
 * hazards as separate areas with no link to their hole, so each area is given
 * to the hole it lies nearest. A green or fairway that two holes plainly share
 * goes to both.
 *
 * A course with no hole lines but with tees and greens mapped is built from
 * those instead (see `inferHoles`). Where such a course carries no hole
 * numbers either, they are worked out by walking it, and `notice` says so.
 *
 * The result does not depend on the order of the elements. A club with more
 * holes than a set holds is cut to the first ones by number, and says so in `notice`.
 *
 * Throws when the course has neither hole lines nor both tees and greens,
 * which is common: many courses are only an outline.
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
  /** An element's outlines as mapped: a way's own, or those of a multipolygon's outer ways. */
  const outlines = (element: OverpassElement) => (element.type === "relation" ? (element.members ?? []).filter((member) => member.role !== "inner").map((member) => line(member.geometry)) : [line(element.geometry)]);

  // A course is small enough for a flat projection about its own centre: metres east and north.
  // That centre is taken from the hole lines, or without any from the tees and greens the holes will be built from.
  const anchor = holeWays.length
    ? holeWays.flatMap((way) => way.points)
    : elements
        .filter((element) => element.tags?.golf === "tee" || element.tags?.golf === "green")
        .flatMap((element) => outlines(element).flat())
        .sort((a, b) => a.lon - b.lon || a.lat - b.lat);
  if (!anchor.length) throw new Error(NO_HOLES_MESSAGE);
  const lat0 = anchor.reduce((sum, point) => sum + point.lat, 0) / anchor.length;
  // Averaged as differences from one point: the plain mean of 179.9° and -179.9° is 0°, half a world away.
  const lon0 = anchor[0]!.lon + anchor.reduce((sum, point) => sum + wrapDegrees(point.lon - anchor[0]!.lon), 0) / anchor.length;
  const metresPerDegreeLon = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const project = (point: LatLon): Point2D => ({ x: wrapDegrees(point.lon - lon0) * metresPerDegreeLon, y: (point.lat - lat0) * 110_540 });

  const lined = holeWays.map((way): Draft => {
    const centreline = way.points.map(project);
    const lengthM = lineLength(centreline);
    return {
      ref: refOf(way.tags.ref),
      hole: { number: 0, par: parFor(way.tags.par, lengthM), yards: Math.round(lengthM * YARDS_PER_METRE), centreline, tees: [], fairways: [], greens: [], bunkers: [], water: [], rough: [] },
    };
  });

  const areas: Area[] = [];
  for (const element of elements) {
    const kind = FEATURE_KINDS[element.tags?.golf ?? ""];
    if (!kind) continue;
    // A multipolygon's outer rings. Islands (inner rings) are ignored: at ornament scale they are specks.
    const projected = outlines(element).map((outline) => outline.map(project));
    for (const outline of element.type === "relation" ? joined(projected) : projected) {
      const outer = ring(outline);
      if (outer) areas.push({ kind, outer, centre: ringCentroid(outer), ref: refOf(element.tags?.ref) });
    }
  }
  areas.sort((a, b) => byPosition(a.centre, b.centre) || a.kind.localeCompare(b.kind) || a.outer.length - b.outer.length || (a.ref ?? 0) - (b.ref ?? 0));

  // No hole lines: the holes are worked out from the tees and greens, with the flags and the clubhouse as clues.
  let inferred: ReturnType<typeof inferHoles> | undefined;
  if (!lined.length) {
    /** Where a node is, or the middle of a way's points. */
    const spot = (element: OverpassElement): Point2D[] => {
      const points = (isLatLon(element) ? [element] : line(element.geometry)).map(project);
      return points.length ? [{ x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length }] : [];
    };
    const pins = elements
      .filter((element) => element.tags?.golf === "pin")
      .flatMap((element) => {
        const ref = refOf(element.tags?.ref);
        return ref === undefined ? [] : spot(element).map((point) => ({ point, ref }));
      });
    const clubhouses = elements.filter((element) => element.tags?.golf === "clubhouse").flatMap(spot);
    inferred = inferHoles(areas, pins.sort((a, b) => byPosition(a.point, b.point) || a.ref - b.ref), clubhouses.sort(byPosition));
    if (!inferred.drafts.length) throw new Error(NO_HOLES_MESSAGE);
  }
  const drafts = inferred?.drafts ?? lined;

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
    } else if (inferred?.teeOwners.has(area)) {
      // A hole built from its tees keeps all of them, the forward tee too, however far up the hole it stands.
      inferred.teeOwners.get(area)!.hole.tees.push(polygon(area));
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

  numberHoles(drafts, inferred?.walk);
  const guessed = inferred !== undefined && drafts.some((draft) => draft.ref === undefined);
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
    // One notice at a time: that the numbers are a guess matters more than that a big club was cut short.
    ...(guessed ? { notice: NUMBERS_INFERRED_MESSAGE } : shown.length < holes.length ? { notice: formatMessage(HOLES_LEFT_OUT_MESSAGE, { count: holes.length, shown: shown.length }) } : {}),
  };
}
