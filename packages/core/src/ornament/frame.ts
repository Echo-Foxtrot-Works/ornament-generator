import { clipPolygons, offsetPolygons, unionPolygons } from "../geometry/clip.ts";
import { circle, polygonBounds, rectangle, solid, translatePolygons } from "../geometry/shapes.ts";
import type { FrameContext } from "../module/contract.ts";
import type { FrameConfigV1, FrameShape } from "../project/config.ts";
import type { Point2D, Polygon } from "../types.ts";

/** Narrowest strip of 3 mm sheet that survives cutting and handling. */
export const MIN_FEATURE_MM = 1.5;

// The hanger does not scale with the ornament: ribbon and hooks are the same size on any tree.
const HANGER_RADIUS_MM = 4.5;
const HANGER_HOLE_RADIUS_MM = 1.75;

/** An arch's width, as a fraction of its height. */
const ARCH_WIDTH = 0.68;

export interface FrameGeometry {
  shape: FrameShape;
  sizeMm: number;
  ringWidthMm: number;
  /** The ornament's body without cap or hanger. Artwork is clipped to it. */
  body: Polygon[];
  /** The back plate: body, cap and hanger loop, with the hanger hole. */
  silhouette: Polygon[];
  /** The opening inside the ring. */
  window: Polygon[];
  /** The silhouette minus the window: the frame plate before any artwork joins it. */
  ring: Polygon[];
  /** The largest box centred on the origin that fits the window's extent. */
  artwork: { widthMm: number; heightMm: number };
}

function shieldOutline(size: number): Point2D[] {
  const half = size / 2;
  const top = -0.55 * size;
  const shoulder = 0.05 * size;
  const tip = 0.6 * size;
  const steps = 24;
  // Each side runs straight down to the shoulder, then curves in to the tip.
  const curve = (side: 1 | -1) => Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps;
    const control = { x: side * half, y: 0.42 * size };
    return {
      x: (1 - t) ** 2 * side * half + 2 * (1 - t) * t * control.x,
      y: (1 - t) ** 2 * shoulder + 2 * (1 - t) * t * control.y + t ** 2 * tip,
    };
  });
  return [{ x: -half, y: top }, { x: half, y: top }, ...curve(1), ...curve(-1).reverse().slice(1)];
}

function bodyOutline(shape: FrameShape, size: number): Polygon[] {
  switch (shape) {
    case "disc":
    case "bauble":
      return [solid(circle({ x: 0, y: 0 }, size / 2))];
    case "hexagon": {
      // Point up, so the hanger sits on a vertex; `size` is the width across the flats.
      const radius = size / Math.sqrt(3);
      return rounded([solid(Array.from({ length: 6 }, (_, index) => {
        const angle = (index / 6) * Math.PI * 2 - Math.PI / 2;
        return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
      }))], size * 0.05);
    }
    case "shield":
      return rounded([solid(shieldOutline(size))], size * 0.05);
    case "arch": {
      // `size` is the height. A round top, straight sides, and a flat foot with eased corners.
      const half = (ARCH_WIDTH * size) / 2;
      const spring = -size / 2 + half;
      return rounded(unionPolygons([solid(circle({ x: 0, y: spring }, half))], [solid(rectangle(-half, spring, half, size / 2))]), size * 0.05);
    }
  }
}

/** Rounds convex corners: shrink with sharp joins, grow back with round ones. */
function rounded(polygons: Polygon[], radius: number): Polygon[] {
  return offsetPolygons(offsetPolygons(polygons, -radius, "miter"), radius, "round");
}

/** Moves a shape so its bounding box is centred on the origin. */
function centred(polygons: Polygon[]): Polygon[] {
  const bounds = polygonBounds(polygons);
  return translatePolygons(polygons, -(bounds.minX + bounds.maxX) / 2, -(bounds.minY + bounds.maxY) / 2);
}

export function buildFrame(config: FrameConfigV1): FrameGeometry {
  const size = config.sizeMm;
  const body = centred(bodyOutline(config.shape, size));
  const ringWidthMm = Math.min(8, Math.max(4, size * 0.06));
  const bodyTop = polygonBounds(body).minY;

  // A bauble wears the metal cap of a glass ornament; the loop stands on it.
  const cap = config.shape === "bauble" ? [solid(rectangle(-0.13 * size, bodyTop - 0.05 * size, 0.13 * size, bodyTop + 0.06 * size))] : [];
  const top = cap.length ? bodyTop - 0.05 * size : bodyTop;
  // The loop overlaps the body by about half its radius, which leaves the hole just clear of it.
  const hangerCentre = { x: 0, y: top - HANGER_RADIUS_MM * 0.45 };
  const loop = [solid(circle(hangerCentre, HANGER_RADIUS_MM, 48))];
  const hole = [solid(circle(hangerCentre, HANGER_HOLE_RADIUS_MM, 32))];

  const silhouette = clipPolygons(unionPolygons(body, cap, loop), hole, "difference");
  const window = offsetPolygons(body, -ringWidthMm, "round");
  const extent = polygonBounds(window);
  return {
    shape: config.shape,
    sizeMm: size,
    ringWidthMm,
    body,
    silhouette,
    window,
    ring: clipPolygons(silhouette, window, "difference"),
    artwork: {
      widthMm: 2 * Math.min(-extent.minX, extent.maxX),
      heightMm: 2 * Math.min(-extent.minY, extent.maxY),
    },
  };
}

export function frameContext(frame: FrameGeometry): FrameContext {
  return { artwork: { ...frame.artwork }, window: frame.window, ringWidthMm: frame.ringWidthMm, minFeatureMm: MIN_FEATURE_MM };
}
