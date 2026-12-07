import { polygonArea, polygonBounds, ringCentroid, type Bounds, type Point2D, type Polygon } from "@ornaments/core";
import type { HoleModel } from "../model.ts";

/** A hole in ornament space: millimetres, tee at the bottom, green at the top. */
export interface FittedHole {
  centreline: Point2D[];
  tees: Polygon[];
  fairways: Polygon[];
  greens: Polygon[];
  bunkers: Polygon[];
  water: Polygon[];
  /** The mown rough round the hole at the hole's own scale, where it is mapped. It takes no part in the fit: what does not fit is cut off. */
  rough: Polygon[];
  /** Cart paths, woods and single trees, placed like the rough. `woods` is unset when the source says nothing about trees. */
  paths: Point2D[][];
  woods?: Polygon[];
  trees: Point2D[];
}

/**
 * At true scale a green on a 500 m hole is a 3 mm dot. Features smaller than
 * these radii (of a circle of equal area) are enlarged about their own centre,
 * which is how course guides and scorecards draw them too.
 */
export const MINIMUM_RADIUS_MM = { green: 4.2, bunker: 1.9, water: 4, tee: 1.7 } as const;

type Transform = (point: Point2D) => Point2D;

const mapPolygon = (polygon: Polygon, transform: Transform): Polygon => ({ outer: polygon.outer.map(transform), holes: polygon.holes.map((hole) => hole.map(transform)) });
const distance = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);
const equalAreaRadius = (polygon: Polygon) => Math.sqrt(polygonArea([polygon]) / Math.PI);

/** A feature smaller than a circle of `minimumRadius` (by area) enlarged about its own centre to that size. */
export function atLeast(polygon: Polygon, minimumRadius: number): Polygon {
  const radius = equalAreaRadius(polygon);
  if (radius === 0 || radius >= minimumRadius) return polygon;
  const centre = ringCentroid(polygon.outer);
  const factor = minimumRadius / radius;
  return mapPolygon(polygon, (point) => ({ x: centre.x + (point.x - centre.x) * factor, y: centre.y + (point.y - centre.y) * factor }));
}

/** Moves a hazard out along the line from the green's centre until it only just laps the green. */
function clearOf(green: Polygon | undefined, hazard: Polygon): Polygon {
  if (!green) return hazard;
  const from = ringCentroid(green.outer);
  const centre = ringCentroid(hazard.outer);
  const distance = Math.hypot(centre.x - from.x, centre.y - from.y);
  const wanted = equalAreaRadius(green) * 0.9 + equalAreaRadius(hazard);
  if (distance >= wanted) return hazard;
  const direction = distance > 1e-6 ? { x: (centre.x - from.x) / distance, y: (centre.y - from.y) / distance } : { x: 1, y: 0 };
  return mapPolygon(hazard, (point) => ({ x: point.x + direction.x * (wanted - distance), y: point.y + direction.y * (wanted - distance) }));
}

/**
 * A hazard counts towards the hole's extent only this far beyond the hole
 * itself, in metres. Far enough to keep a greenside bunker in view; a lake
 * 600 m long beside a par 3 must not shrink tee and green to a dot. What lies
 * further out is cut off by the window.
 */
const HAZARD_MARGIN_M = 30;
/**
 * The smallest extent a hole is scaled by, in metres: a short pitch. A hole
 * whose line has no length (two identical points, which real data does hold)
 * would otherwise be magnified without limit; this way it comes out as its
 * green at a fixed, sensible size.
 */
const MIN_EXTENT_M = 60;
/** A tee and green nearer than this give no direction of play, in metres; the hole is then left with north up. */
const MIN_BEARING_M = 1;

/**
 * Turns a hole so play runs straight up, scales it to fill `box`, and
 * enlarges features that would be too small to cut or to see.
 */
export function fitHole(hole: HoleModel, box: Bounds): FittedHole {
  const tee = hole.centreline[0];
  const pin = hole.centreline.at(-1);
  // Course space has north up; ornament space has y down. Flip first, then turn, so a dogleg left stays a dogleg left.
  // A line that ends where it starts has no bearing, and atan2 of nothing would pick one from rounding noise.
  const heading = tee && pin && Math.hypot(pin.x - tee.x, pin.y - tee.y) >= MIN_BEARING_M ? Math.atan2(-(pin.y - tee.y), pin.x - tee.x) : -Math.PI / 2;
  const turn = -Math.PI / 2 - heading;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const upright: Transform = (point) => ({ x: point.x * cos + point.y * sin, y: point.x * sin - point.y * cos });

  // The scale comes from the hole itself: the line of play, tees, fairways and greens.
  const played = polygonBounds([...hole.tees, ...hole.fairways, ...hole.greens, { outer: hole.centreline, holes: [] }].map((polygon) => mapPolygon(polygon, upright)));
  if (!Number.isFinite(played.minX)) return { centreline: [], tees: [], fairways: [], greens: [], bunkers: [], water: [], rough: [], paths: [], trees: [] };
  const hazards = polygonBounds([...hole.bunkers, ...hole.water].map((polygon) => mapPolygon(polygon, upright)));
  const extent: Bounds = {
    minX: Math.min(played.minX, Math.max(hazards.minX, played.minX - HAZARD_MARGIN_M)),
    minY: Math.min(played.minY, Math.max(hazards.minY, played.minY - HAZARD_MARGIN_M)),
    maxX: Math.max(played.maxX, Math.min(hazards.maxX, played.maxX + HAZARD_MARGIN_M)),
    maxY: Math.max(played.maxY, Math.min(hazards.maxY, played.maxY + HAZARD_MARGIN_M)),
  };

  const scale = Math.min((box.maxX - box.minX) / Math.max(extent.maxX - extent.minX, MIN_EXTENT_M), (box.maxY - box.minY) / Math.max(extent.maxY - extent.minY, MIN_EXTENT_M));
  const place: Transform = (point) => {
    const turned = upright(point);
    return {
      x: (box.minX + box.maxX) / 2 + (turned.x - (extent.minX + extent.maxX) / 2) * scale,
      y: (box.minY + box.maxY) / 2 + (turned.y - (extent.minY + extent.maxY) / 2) * scale,
    };
  };

  const placed = (polygons: Polygon[], minimumRadius: number) => polygons.map((polygon) => atLeast(mapPolygon(polygon, place), minimumRadius));
  const greens = placed(hole.greens, MINIMUM_RADIUS_MM.green);
  // Hazards are pushed clear of the green the hole is played to: the one at the end of its line, wherever it comes in the list.
  const end = pin ? place(pin) : undefined;
  const playedTo = end ? [...greens].sort((a, b) => distance(ringCentroid(a.outer), end) - distance(ringCentroid(b.outer), end))[0] : undefined;
  return {
    centreline: hole.centreline.map(place),
    tees: placed(hole.tees, MINIMUM_RADIUS_MM.tee),
    fairways: hole.fairways.map((polygon) => mapPolygon(polygon, place)),
    greens,
    bunkers: placed(hole.bunkers, MINIMUM_RADIUS_MM.bunker).map((bunker) => clearOf(playedTo, bunker)),
    water: placed(hole.water, MINIMUM_RADIUS_MM.water).map((pond) => clearOf(playedTo, pond)),
    rough: (hole.rough ?? []).map((polygon) => mapPolygon(polygon, place)),
    paths: (hole.paths ?? []).map((path) => path.map(place)),
    ...(hole.woods ? { woods: hole.woods.map((polygon) => mapPolygon(polygon, place)) } : {}),
    trees: (hole.trees ?? []).map(place),
  };
}
