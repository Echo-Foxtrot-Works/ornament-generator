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
}

/**
 * At true scale a green on a 500 m hole is a 3 mm dot. Features smaller than
 * these radii (of a circle of equal area) are enlarged about their own centre,
 * which is how course guides and scorecards draw them too.
 */
export const MINIMUM_RADIUS_MM = { green: 4.2, bunker: 1.9, water: 4, tee: 1.7 } as const;

type Transform = (point: Point2D) => Point2D;

const mapPolygon = (polygon: Polygon, transform: Transform): Polygon => ({ outer: polygon.outer.map(transform), holes: polygon.holes.map((hole) => hole.map(transform)) });
const equalAreaRadius = (polygon: Polygon) => Math.sqrt(polygonArea([polygon]) / Math.PI);

function atLeast(polygon: Polygon, minimumRadius: number): Polygon {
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
 * Turns a hole so play runs straight up, scales it to fill `box`, and
 * enlarges features that would be too small to cut or to see.
 */
export function fitHole(hole: HoleModel, box: Bounds): FittedHole {
  const tee = hole.centreline[0];
  const pin = hole.centreline.at(-1);
  // Course space has north up; ornament space has y down. Flip first, then turn, so a dogleg left stays a dogleg left.
  const heading = tee && pin ? Math.atan2(-(pin.y - tee.y), pin.x - tee.x) : -Math.PI / 2;
  const turn = -Math.PI / 2 - heading;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const upright: Transform = (point) => ({ x: point.x * cos + point.y * sin, y: point.x * sin - point.y * cos });

  const features = [...hole.tees, ...hole.fairways, ...hole.greens, ...hole.bunkers, ...hole.water, { outer: hole.centreline, holes: [] }].map((polygon) => mapPolygon(polygon, upright));
  const extent = polygonBounds(features);
  if (!Number.isFinite(extent.minX)) return { centreline: [], tees: [], fairways: [], greens: [], bunkers: [], water: [] };

  const scale = Math.min((box.maxX - box.minX) / Math.max(extent.maxX - extent.minX, 1e-6), (box.maxY - box.minY) / Math.max(extent.maxY - extent.minY, 1e-6));
  const place: Transform = (point) => {
    const turned = upright(point);
    return {
      x: (box.minX + box.maxX) / 2 + (turned.x - (extent.minX + extent.maxX) / 2) * scale,
      y: (box.minY + box.maxY) / 2 + (turned.y - (extent.minY + extent.maxY) / 2) * scale,
    };
  };

  const placed = (polygons: Polygon[], minimumRadius: number) => polygons.map((polygon) => atLeast(mapPolygon(polygon, place), minimumRadius));
  const greens = placed(hole.greens, MINIMUM_RADIUS_MM.green);
  return {
    centreline: hole.centreline.map(place),
    tees: placed(hole.tees, MINIMUM_RADIUS_MM.tee),
    fairways: hole.fairways.map((polygon) => mapPolygon(polygon, place)),
    greens,
    bunkers: placed(hole.bunkers, MINIMUM_RADIUS_MM.bunker).map((bunker) => clearOf(greens[0], bunker)),
    water: placed(hole.water, MINIMUM_RADIUS_MM.water).map((pond) => clearOf(greens[0], pond)),
  };
}
