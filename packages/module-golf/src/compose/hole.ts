import { clipPolygons, offsetPolygons, pointInPolygons, polygonArea, polygonBounds, rectangle, ringCentroid, solid, strokeLines, unionPolygons, type DesignEngraving, type DesignRegion, type FrameContext, type OrnamentDesign, type Point2D, type Polygon } from "@ornaments/core";
import type { HoleModel } from "../model.ts";
import { createRng } from "../rng.ts";
import { fitHole, type FittedHole } from "./fit.ts";

export interface ComposeOptions {
  /** The top line of the caption, normally the course name. */
  title: string;
  showYardage: boolean;
  trees: boolean;
}

/** The caption band fills the window below this fraction of the artwork height (0 is the centre). */
const BAND_TOP = 0.22;
/** How much each side of a fairway is widened, as a fraction of the artwork width. */
const FAIRWAY_GROW = 0.035;
/** A stranded part of the strip smaller than this is a crumb, in square millimetres: under about 3 mm across. */
const CRUMB_MM2 = 10;
/** Grass left showing around the green and the tee, so they read as sitting on the hole. */
const APRON_MM = 1.2;

/** The smallest the hole is drawn to bring its green into the window, as a fraction of the room it normally fills. */
const SMALLEST_FIT = 0.5;

const moved = (fitted: FittedHole, dx: number): FittedHole => {
  const shift = (point: Point2D) => ({ x: point.x + dx, y: point.y });
  const all = (polygons: Polygon[]) => polygons.map((polygon) => ({ outer: polygon.outer.map(shift), holes: polygon.holes.map((ring) => ring.map(shift)) }));
  return { centreline: fitted.centreline.map(shift), tees: all(fitted.tees), fairways: all(fitted.fairways), greens: all(fitted.greens), bunkers: all(fitted.bunkers), water: all(fitted.water), rough: all(fitted.rough), paths: fitted.paths.map((path) => path.map(shift)), ...(fitted.woods ? { woods: all(fitted.woods) } : {}), trees: fitted.trees.map(shift) };
};

/**
 * The hole in ornament space: fitted into the part of the artwork box above
 * the caption band, then adjusted until every green, with its apron, shows
 * through the window.
 *
 * The artwork box bounds the window but the window does not fill it: a disc's
 * window is round and a hexagon's comes to a point at the top, where the green
 * is. A dogleg stands with tee and green well to one side of the box, and on a
 * hexagon half the green would lie under the ring. So the hole is first slid
 * sideways as far as it has room, and failing that drawn a little smaller,
 * standing on the band, which brings the green down to where the window is wider.
 * The first arrangement that works is the smallest change tried.
 */
export function placeHole(hole: HoleModel, frame: FrameContext): FittedHole {
  const { widthMm: width, heightMm: height } = frame.artwork;
  const full = { minX: -0.36 * width, maxX: 0.36 * width, minY: -0.44 * height, maxY: (BAND_TOP - 0.07) * height };
  const room = offsetPolygons(frame.window, -APRON_MM);
  // Every corner inside is enough: the windows are convex.
  const greensShow = (fitted: FittedHole) => fitted.greens.every((green) => green.outer.every((point) => pointInPolygons(point, room)));

  let fitted = fitHole(hole, full);
  if (!room.length) return fitted;
  for (let step = 0; 1 - step * 0.05 >= SMALLEST_FIT - 1e-9; step += 1) {
    const scale = 1 - step * 0.05;
    fitted = fitHole(hole, { minX: full.minX * scale, maxX: full.maxX * scale, minY: full.maxY - (full.maxY - full.minY) * scale, maxY: full.maxY });
    if (!fitted.greens.length) return fitted;
    // Sideways there is as much room as keeps the hole itself inside the full box; hazards may run out under the ring.
    const played = polygonBounds([...fitted.tees, ...fitted.fairways, ...fitted.greens, { outer: fitted.centreline, holes: [] }]);
    const greens = polygonBounds(fitted.greens);
    const centring = -(greens.minX + greens.maxX) / 2;
    const slide = Math.min(Math.max(centring, Math.min(0, full.minX - played.minX)), Math.max(0, full.maxX - played.maxX));
    for (const part of [0, 0.25, 0.5, 0.75, 1]) {
      const candidate = part === 0 ? fitted : moved(fitted, slide * part);
      if (greensShow(candidate)) return candidate;
    }
  }
  return fitted;
}

/**
 * One hole as a three-layer ornament.
 *
 * - Frame plate: a caption band across the bottom of the window, and the hole
 *   itself (tee, fairway, green surround) as one strip. A spine along the line
 *   of play runs from the band to the top of the ring, so the strip is always
 *   one piece joined at both ends, whatever shape the fairway is.
 * - Inlays: bunkers and water, flush with the frame plate.
 * - Accents: the green and the tee, raised on top.
 * - Back plate: trees engraved in the rough that shows through the window.
 */
export function composeHole(hole: HoleModel, options: ComposeOptions, frame: FrameContext): OrnamentDesign {
  const { widthMm: width, heightMm: height } = frame.artwork;
  const bandTop = BAND_TOP * height;
  const fitted = placeHole(hole, frame);

  const band = [solid(rectangle(-width, bandTop, width, height))];
  const tee = fitted.centreline[0];
  const pin = fitted.centreline.at(-1);
  const spineHalfWidth = Math.max(3, frame.minFeatureMm * 2);
  // The spine runs through where the tee and green actually are, which in real data is rarely where the
  // hole's line starts and ends: a green mapped 25 m off the line of a short hole is 20 mm off on the ornament.
  // Straight down from the tee into the band, and straight up from the green past the ring.
  const teeAt = tee ? (nearestCentre(fitted.tees, tee) ?? tee) : undefined;
  const greenAt = pin ? (nearestCentre(fitted.greens, pin) ?? pin) : undefined;
  const spine = teeAt && greenAt ? [{ x: teeAt.x, y: bandTop + 2 }, teeAt, ...fitted.centreline, greenAt, { x: greenAt.x, y: -height }] : [];
  // Anything else the plate carries is tied to the spine by its nearest corner: a second tee, a
  // fairway drawn beside a dogleg's straight line. Without a tie it would be an island, left out
  // of the plate, and whatever is glued on top of it would have nothing under it.
  const lines = spine.length ? [spine, ...[...fitted.fairways, ...fitted.greens, ...fitted.tees].flatMap((polygon) => tie(polygon, spine))] : [];
  // At true scale a fairway is barely wider than the spine, and the hole reads as a noodle. Fatten it.
  const fairways = offsetPolygons(fitted.fairways, FAIRWAY_GROW * width);
  // What the cut will keep of a shape: nothing narrower than the minimum feature. The planner applies the
  // same rule, so judging connections on anything else would miss what it then finds.
  const cuttable = (polygons: Polygon[]) => offsetPolygons(offsetPolygons(polygons, -frame.minFeatureMm / 2), frame.minFeatureMm / 2);
  const layout = () => {
    const strip = unionPolygons(fairways, strokeLines(lines, spineHalfWidth), offsetPolygons([...fitted.greens, ...fitted.tees], APRON_MM));
    // A hazard may bite into the strip but never through a line, and never under the green or into the band.
    const keepClear = unionPolygons(strokeLines(lines, spineHalfWidth - 1), offsetPolygons(fitted.greens, 0.5), band);
    const inlay = (polygons: Polygon[]) => cuttable(clipPolygons(polygons, keepClear, "difference"));
    return { strip, water: inlay(fitted.water), bunkers: inlay(fitted.bunkers) };
  };
  /** The parts of the strip that hazard pockets leave with no way to the spine. */
  const strandedParts = (strip: Polygon[], pockets: Polygon[]) => {
    const main = strokeLines([spine], 0.5);
    return cuttable(clipPolygons(strip, pockets, "difference")).filter((part) => !clipPolygons([part], main, "intersection").length);
  };
  let { strip, water, bunkers } = layout();
  // A hazard's pocket can cut a lobe of fairway off from the rest. Tie each such part back, and lay
  // the hole out again with the new ties protected. Twice is enough: a tie cannot be cut.
  for (let pass = 0; pass < 2 && spine.length; pass += 1) {
    const lobes = strandedParts(strip, [...water, ...bunkers]).filter((part) => polygonArea([part]) >= CRUMB_MM2);
    if (!lobes.length) break;
    lines.push(...lobes.flatMap((part) => tie(part, spine)));
    ({ strip, water, bunkers } = layout());
  }
  // What is left stranded is crumbs: a speck of fairway between two bunkers side by side. Not worth a
  // tie, and too small to glue. It goes to the pocket, so the two bunkers share one.
  if (spine.length) strip = clipPolygons(strip, offsetPolygons(strandedParts(strip, [...water, ...bunkers]), 0.2), "difference");

  const regions: DesignRegion[] = [
    { id: "band", name: "Caption band", layer: "frame", attach: "frame", material: "fairway", polygons: band },
    { id: "hole", name: "Fairway", layer: "frame", attach: "frame", material: "fairway", polygons: strip },
    { id: "water", name: "Water", layer: "frame", attach: "glue", material: "water", polygons: water },
    { id: "bunker", name: "Bunker", layer: "frame", attach: "glue", material: "sand", polygons: bunkers },
    { id: "tee", name: "Tee", layer: "accent", attach: "glue", material: "tee", polygons: fitted.tees },
    { id: "green", name: "Green", layer: "accent", attach: "glue", material: "green", polygons: fitted.greens },
  ];

  const engravings: DesignEngraving[] = fitted.greens.map((green, index) => ({ id: `flag-${index + 1}`, layer: "accent", kind: "line", paths: flag(ringCentroid(green.outer)) }));
  if (options.trees) {
    const occupied = offsetPolygons(unionPolygons(strip, water, bunkers, band), 2.4);
    engravings.push({ id: "trees", layer: "back", kind: "line", paths: trees(hole, occupied, { minX: -width / 2, maxX: width / 2, minY: -height / 2, maxY: bandTop }) });
  }

  const facts = [`Hole ${hole.number}`, `Par ${hole.par}`, ...(options.showYardage && hole.yards ? [`${hole.yards} yds`] : [])];
  return {
    regions: regions.filter((region) => region.polygons.length),
    engravings,
    texts: [
      { id: "course", layer: "frame", role: "title", text: options.title },
      { id: "facts", layer: "frame", role: "caption", text: facts.join(" · ") },
    ],
  };
}

/** The centre of whichever polygon lies nearest `to`. */
export function nearestCentre(polygons: Polygon[], to: Point2D): Point2D | undefined {
  return polygons
    .map((polygon) => ringCentroid(polygon.outer))
    .sort((a, b) => Math.hypot(a.x - to.x, a.y - to.y) - Math.hypot(b.x - to.x, b.y - to.y))[0];
}

/** The point of segment a–b nearest `point`. */
function nearestOnSegment(point: Point2D, a: Point2D, b: Point2D): Point2D {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/**
 * The shortest line from a polygon's outline to a path, or nothing when they
 * already touch. Measured from the corners, not the centre: the centre of a
 * curved fairway can lie outside it.
 */
function tie(polygon: Polygon, path: Point2D[]): Point2D[][] {
  let best: { from: Point2D; to: Point2D; distance: number } | undefined;
  for (const from of polygon.outer) {
    for (let index = 1; index < path.length; index += 1) {
      const to = nearestOnSegment(from, path[index - 1]!, path[index]!);
      const distance = Math.hypot(from.x - to.x, from.y - to.y);
      if (!best || distance < best.distance) best = { from, to, distance };
    }
  }
  return best && best.distance > 0.1 ? [[best.from, best.to]] : [];
}

/** A pin with a pennant, standing on `at`. */
export function flag(at: Point2D): Point2D[][] {
  return [[{ x: at.x, y: at.y + 0.6 }, { x: at.x, y: at.y - 3 }, { x: at.x + 2, y: at.y - 2.3 }, { x: at.x, y: at.y - 1.6 }]];
}

/** How large a tree is drawn, in millimetres from its centre to the tips of its outline. Nothing reaches further, so a caller may keep clear by this much. */
const TREE_RADIUS_MM = { min: 1.3, max: 2.3 };
/** About this share of trees are conifers; the rest are broadleaves. */
const CONIFER_SHARE = 0.4;

/**
 * A tree seen from above, as a map draws one, in a single closed line.
 *
 * A broadleaf is a canopy of rounded lobes: a circle whose edge swells out in
 * five to seven bumps with a crease between each. A conifer is a star of
 * seven to nine points, its boughs. Each is turned by its own angle, so no
 * two stand alike. Nothing reaches past `radius`.
 */
function tree(centre: Point2D, radius: number, conifer: boolean, count: number, turn: number): Point2D[] {
  const ring: Point2D[] = [];
  if (conifer) {
    for (let index = 0; index < 2 * count; index += 1) {
      const angle = turn + (index / (2 * count)) * Math.PI * 2;
      const reach = index % 2 ? radius * 0.52 : radius;
      ring.push({ x: centre.x + Math.cos(angle) * reach, y: centre.y + Math.sin(angle) * reach });
    }
  } else {
    // Six steps to a lobe: enough for the bump to read as round at a couple of millimetres across.
    const steps = count * 6;
    for (let index = 0; index < steps; index += 1) {
      const angle = (index / steps) * Math.PI * 2;
      // Widest in the middle of a lobe, drawn in to a crease where two meet.
      const reach = radius * (0.74 + 0.26 * Math.abs(Math.sin((count * angle) / 2)) ** 0.6);
      ring.push({ x: centre.x + Math.cos(angle + turn) * reach, y: centre.y + Math.sin(angle + turn) * reach });
    }
  }
  return [...ring, ring[0]!];
}

/**
 * Trees scattered over the rough, clear of everything glued on top and of each other: a mix of
 * broadleaves and conifers, each a small closed outline to score.
 * With `inside`, a tree's centre must also lie in it: the part of a shaped plate far enough from its edge.
 *
 * With `mapped`, the trees are the course's own and none is invented: one stands at each place in
 * `planted` that is free, and the rest are scattered only over `woods`. Open ground stays open.
 */
export function trees(hole: HoleModel, occupied: Polygon[], area: { minX: number; maxX: number; minY: number; maxY: number }, inside?: Polygon[], mapped?: { woods: Polygon[]; planted: Point2D[] }): Point2D[][] {
  // Seeded from the hole itself, so a hole's trees do not move when an unrelated setting changes.
  const rng = createRng(hole.number * 7919 + (hole.yards ?? 0));
  const placed: { centre: Point2D; radius: number; conifer: boolean; count: number; turn: number }[] = [];
  const clear = (centre: Point2D, radius: number) => placed.every((other) => Math.hypot(other.centre.x - centre.x, other.centre.y - centre.y) >= other.radius + radius + 0.7);
  for (const centre of mapped?.planted ?? []) {
    const radius = rng.range(TREE_RADIUS_MM.min, TREE_RADIUS_MM.max);
    const conifer = rng.range(0, 1) < CONIFER_SHARE;
    const count = Math.floor(rng.range(0, 3));
    const turn = rng.range(0, Math.PI * 2);
    if (placed.length >= 44 || pointInPolygons(centre, occupied) || (inside && !pointInPolygons(centre, inside)) || !clear(centre, radius)) continue;
    placed.push({ centre, radius, conifer, count: (conifer ? 7 : 5) + count, turn });
  }
  for (let attempt = 0; attempt < 260 && placed.length < 44; attempt += 1) {
    const centre = { x: rng.range(area.minX, area.maxX), y: rng.range(area.minY, area.maxY) };
    const radius = rng.range(TREE_RADIUS_MM.min, TREE_RADIUS_MM.max);
    // Drawn for every attempt, used or not, so that one tree more or fewer does not change the look of all that follow.
    const conifer = rng.range(0, 1) < CONIFER_SHARE;
    const count = Math.floor(rng.range(0, 3));
    const turn = rng.range(0, Math.PI * 2);
    if (pointInPolygons(centre, occupied)) continue;
    if (inside && !pointInPolygons(centre, inside)) continue;
    if (mapped && !pointInPolygons(centre, mapped.woods)) continue;
    if (!clear(centre, radius)) continue;
    placed.push({ centre, radius, conifer, count: (conifer ? 7 : 5) + count, turn });
  }
  return placed.map((placing) => tree(placing.centre, placing.radius, placing.conifer, placing.count, placing.turn));
}
