import { circle, clipPolygons, offsetPolygons, pointInPolygons, rectangle, ringCentroid, solid, strokeLines, unionPolygons, type DesignEngraving, type DesignRegion, type FrameContext, type OrnamentDesign, type Point2D, type Polygon } from "@ornaments/core";
import type { HoleModel } from "../model.ts";
import { createRng } from "../rng.ts";
import { fitHole } from "./fit.ts";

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
/** Grass left showing around the green and the tee, so they read as sitting on the hole. */
const APRON_MM = 1.2;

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
  const fitted = fitHole(hole, { minX: -0.36 * width, maxX: 0.36 * width, minY: -0.44 * height, maxY: bandTop - 0.07 * height });

  const band = [solid(rectangle(-width, bandTop, width, height))];
  const tee = fitted.centreline[0];
  const pin = fitted.centreline.at(-1);
  // Straight down from the tee into the band, and straight up from the green past the ring.
  const spine = tee && pin ? [[{ x: tee.x, y: bandTop + 2 }, ...fitted.centreline, { x: pin.x, y: -height }]] : [];
  const spineHalfWidth = Math.max(3, frame.minFeatureMm * 2);
  // At true scale a fairway is barely wider than the spine, and the hole reads as a noodle. Fatten it.
  const fairways = offsetPolygons(fitted.fairways, FAIRWAY_GROW * width);
  const strip = unionPolygons(fairways, strokeLines(spine, spineHalfWidth), offsetPolygons([...fitted.greens, ...fitted.tees], APRON_MM));

  // A hazard may bite into the strip but never through it, and never under the green or into the band.
  const keepClear = unionPolygons(strokeLines(spine, spineHalfWidth - 1), offsetPolygons(fitted.greens, 0.5), band);
  const inlay = (polygons: Polygon[]) => clipPolygons(polygons, keepClear, "difference");
  const water = inlay(fitted.water);
  const bunkers = inlay(fitted.bunkers);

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

/** A pin with a pennant, standing on `at`. */
function flag(at: Point2D): Point2D[][] {
  return [[{ x: at.x, y: at.y + 0.6 }, { x: at.x, y: at.y - 3 }, { x: at.x + 2, y: at.y - 2.3 }, { x: at.x, y: at.y - 1.6 }]];
}

/** Tree symbols scattered over the rough: small circles, clear of everything glued on top and of each other. */
function trees(hole: HoleModel, occupied: Polygon[], area: { minX: number; maxX: number; minY: number; maxY: number }): Point2D[][] {
  // Seeded from the hole itself, so a hole's trees do not move when an unrelated setting changes.
  const rng = createRng(hole.number * 7919 + (hole.yards ?? 0));
  const placed: { centre: Point2D; radius: number }[] = [];
  for (let attempt = 0; attempt < 260 && placed.length < 44; attempt += 1) {
    const centre = { x: rng.range(area.minX, area.maxX), y: rng.range(area.minY, area.maxY) };
    const radius = rng.range(1.1, 1.9);
    if (pointInPolygons(centre, occupied)) continue;
    if (placed.some((tree) => Math.hypot(tree.centre.x - centre.x, tree.centre.y - centre.y) < tree.radius + radius + 0.7)) continue;
    placed.push({ centre, radius });
  }
  return placed.map((tree) => {
    const ring = circle(tree.centre, tree.radius, 14);
    return [...ring, ring[0]!];
  });
}
