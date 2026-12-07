import { circle, clipLines, clipPolygons, offsetPolygons, outlineText, pointInPolygons, polygonArea, polygonBounds, strokeLines, textWidth, unionPolygons, type Bounds, type LidArtwork, type LidContext, type Point2D, type Polygon } from "@ornaments/core";
import type { CourseModel, HoleModel } from "../model.ts";
import { atLeast } from "./fit.ts";

/** Rough left between two holes laid side by side, and between two rows of them, in metres. */
const HOLE_GAP_M = 16;
const ROW_GAP_M = 40;
/** The smallest extent a course is scaled by, in metres: one short hole. */
const MIN_EXTENT_M = 60;
/** A mapped course keeps north at the top unless turning it a quarter draws it this much larger. */
const TURN_GAIN = 1.25;
/** On the lid a green is a dot, so it is drawn at least this large, in millimetres (the radius of a circle of equal area). */
const GREEN_MIN_MM = 1.5;
/** A bunker smaller than this is left out: at the scale of a whole course most are. */
const BUNKER_MIN_MM = 0.8;
/** Bare wood left between two outlines, so each reads as a shape of its own. */
const AREA_GAP_MM = 0.5;
/** A strip narrower than twice this is not worth an outline, nor an area smaller than this, in square millimetres. */
const THIN_MM = 0.3;
const SMALL_MM2 = 0.8;
/** The hole numbers: their em as a fraction of the area's shorter side, within these limits in millimetres. */
const NUMBER_SIZE = 0.045;
const NUMBER_MIN_MM = 2.8;
const NUMBER_MAX_MM = 4;
/** The tee is a dot of this radius; the line of play starts this far from it and stops this short of the fairway or green. */
const TEE_DOT_MM = 0.5;
const LINE_START_MM = 1.1;
const LINE_STOP_MM = 0.5;
/** Water is ruled with level lines this far apart, kept this far inside its outline. */
const WAVE_GAP_MM = 0.9;
const WAVE_INSET_MM = 0.35;
/** The ruling keeps this far off a tee and a line of play that lie over the water. */
const WAVE_CLEAR_MM = 0.5;
/** A stroke of the ruling shorter than this is a speck, and is left out. */
const WAVE_MIN_MM = 0.7;
/**
 * A hole of par 4 or 5 with no fairway on the map is given one: a band this
 * wide either side of its line of play, over this stretch of it. Without it
 * the hole is a line and a dot beside holes that have a shape.
 */
const FAIRWAY_HALF_M = 14;
const FAIRWAY_FROM = 0.3;
const FAIRWAY_TO = 0.9;
/**
 * The card beside the map: its em at most and at least, in millimetres, the
 * height of a row at most, the space between its columns as a fraction of the
 * em, and the bare wood between it and the map.
 */
const CARD_MAX_MM = 3.4;
const CARD_MIN_MM = 2.2;
const CARD_ROW_MAX_MM = 6.2;
const CARD_COLUMN_GAP = 0.8;
const CARD_GAP_MM = 5;
const CARD_INSET_MM = 1;
/** The card is added when the map beside it is still drawn at this much of the size it would have alone. */
const CARD_COST = 0.9;
/** The line of play is walked in steps of this length. */
const STEP_MM = 0.4;

type Transform = (point: Point2D) => Point2D;

const mapPolygon = (polygon: Polygon, transform: Transform): Polygon => ({ outer: polygon.outer.map(transform), holes: polygon.holes.map((hole) => hole.map(transform)) });
const mapHole = (hole: HoleModel, transform: Transform): HoleModel => ({
  ...hole,
  centreline: hole.centreline.map(transform),
  tees: hole.tees.map((polygon) => mapPolygon(polygon, transform)),
  fairways: hole.fairways.map((polygon) => mapPolygon(polygon, transform)),
  greens: hole.greens.map((polygon) => mapPolygon(polygon, transform)),
  bunkers: hole.bunkers.map((polygon) => mapPolygon(polygon, transform)),
  water: hole.water.map((polygon) => mapPolygon(polygon, transform)),
  ...(hole.rough ? { rough: hole.rough.map((polygon) => mapPolygon(polygon, transform)) } : {}),
  ...(hole.paths ? { paths: hole.paths.map((path) => path.map(transform)) } : {}),
  ...(hole.woods ? { woods: hole.woods.map((polygon) => mapPolygon(polygon, transform)) } : {}),
  ...(hole.trees ? { trees: hole.trees.map(transform) } : {}),
});
const line = (points: Point2D[]): Polygon => ({ outer: points, holes: [] });
/** Everything a hole is made of, hazards included: what it needs room for beside its neighbours. */
const wholeHole = (hole: HoleModel) => polygonBounds([...hole.tees, ...hole.fairways, ...hole.greens, ...hole.bunkers, ...hole.water, line(hole.centreline)]);
/** What is played: the extent a drawing of the course is scaled by. A lake that runs off the map is cut off, not fitted in. */
const played = (holes: readonly HoleModel[]) => polygonBounds(holes.flatMap((hole) => [...hole.tees, ...hole.fairways, ...hole.greens, line(hole.centreline)]));

/**
 * Holes that each lie on a plane of their own, laid out as a course: side by
 * side, played out and back in turn, so each tee stands beside the green
 * before it. With more than one row, the second runs back under the first,
 * and the tenth tee is near the ninth green. The result is in course space,
 * metres with north up, like a course read from a map.
 */
export function routedHoles(holes: readonly HoleModel[], rows: number): HoleModel[] {
  const perRow = Math.ceil(holes.length / Math.max(1, rows));
  const course: HoleModel[] = [];
  let top = 0;
  for (let start = 0, row = 0; start < holes.length; start += perRow, row += 1) {
    const eastward = row % 2 === 0;
    let along = 0;
    let teeY = 0;
    const placed = holes.slice(start, start + perRow).map((hole, index) => {
      // Every other hole is played back the way the last one came.
      const turned = index % 2 === 0 ? hole : mapHole(hole, (point) => ({ x: -point.x, y: -point.y }));
      const bounds = wholeHole(turned);
      const dx = eastward ? along - bounds.minX : -along - bounds.maxX;
      const dy = teeY - (turned.centreline[0]?.y ?? 0);
      along += bounds.maxX - bounds.minX + HOLE_GAP_M;
      teeY = (turned.centreline.at(-1)?.y ?? 0) + dy;
      return mapHole(turned, (point) => ({ x: point.x + dx, y: point.y + dy }));
    });
    const bounds = polygonBounds(placed.map((hole) => wholeHole(hole)).map((box) => line([{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.maxY }])));
    const dx = -(bounds.minX + bounds.maxX) / 2;
    const dy = top - bounds.maxY;
    course.push(...placed.map((hole) => mapHole(hole, (point) => ({ x: point.x + dx, y: point.y + dy }))));
    top -= bounds.maxY - bounds.minY + ROW_GAP_M;
  }
  return course;
}

const quarterTurn = (holes: readonly HoleModel[]) => holes.map((hole) => mapHole(hole, (point) => ({ x: -point.y, y: point.x })));

/** The scale at which `holes` fill a box, in millimetres to the metre. */
function scaleFor(holes: readonly HoleModel[], widthMm: number, heightMm: number): { scale: number; extent: Bounds } {
  const extent = played(holes);
  return { extent, scale: Math.min(widthMm / Math.max(extent.maxX - extent.minX, MIN_EXTENT_M), heightMm / Math.max(extent.maxY - extent.minY, MIN_EXTENT_M)) };
}

/** A line with a point every `STEP_MM` or so, so it can be stopped anywhere along its length. */
function walked(points: readonly Point2D[]): Point2D[] {
  const out: Point2D[] = [];
  points.forEach((to, index) => {
    const from = points[index - 1];
    if (!from) return void out.push(to);
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / STEP_MM));
    for (let step = 1; step <= steps; step += 1) out.push({ x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps });
  });
  return out;
}

type Engravings = LidArtwork["engravings"];

/**
 * The holes as a scorecard lists them: number, par and, when asked for and
 * known for every hole, yards, with a total under a rule. One column block
 * per `halves` entry. Undefined when the rows would be too small to engrave.
 */
function scorecard(halves: readonly (readonly HoleModel[])[], heightMm: number, yardage: boolean): { widthMm: number; draw(half: number, left: number): Engravings } | undefined {
  const rowCount = Math.max(...halves.map((half) => half.length)) + 2;
  const pitch = Math.min(CARD_ROW_MAX_MM, heightMm / rowCount);
  const em = Math.min(CARD_MAX_MM, pitch * 0.62);
  if (em < CARD_MIN_MM) return undefined;
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const tables = halves.map((half, index) => [
    ["Hole", "Par", ...(yardage ? ["Yds"] : [])],
    ...half.map((hole) => [String(hole.number), String(hole.par), ...(yardage ? [String(hole.yards ?? "")] : [])]),
    [halves.length === 1 ? "Total" : index === 0 ? "Out" : "In", String(sum(half.map((hole) => hole.par))), ...(yardage ? [String(sum(half.map((hole) => hole.yards ?? 0)))] : [])],
  ]);
  // Every block has the same columns, so the two sides of the lid match.
  const columns = tables[0]![0]!.map((_, column) => Math.max(...tables.flatMap((table) => table.map((row) => textWidth(row[column] ?? "", em)))));
  const widthMm = sum(columns) + CARD_COLUMN_GAP * em * (columns.length - 1);
  return {
    widthMm,
    draw(half, left) {
      const table = tables[half]!;
      const top = -(table.length * pitch) / 2;
      const out: Engravings = [];
      table.forEach((row, index) => {
        let right = left;
        const paths = row.flatMap((cell, column) => {
          right += columns[column]! + (column ? CARD_COLUMN_GAP * em : 0);
          // Figures line up on their last digit.
          return rings(outlineText(cell, em, right - textWidth(cell, em) / 2, top + index * pitch + pitch / 2 + 0.35 * em));
        });
        out.push({ id: `card-${half + 1}-row-${index}`, kind: "fill", paths });
      });
      const rule = (y: number): Point2D[] => [{ x: left, y }, { x: left + widthMm, y }];
      out.push({ id: `card-${half + 1}-rules`, kind: "line", paths: [rule(top + pitch), rule(top + (table.length - 1) * pitch)] });
      return out;
    },
  };
}

const equalAreaRadius = (polygon: Polygon) => Math.sqrt(polygonArea([polygon]) / Math.PI);
/** Without what is too thin or too small to read. */
const worthDrawing = (polygons: Polygon[]) => offsetPolygons(offsetPolygons(polygons, -THIN_MM), THIN_MM).filter((polygon) => polygonArea([polygon]) >= SMALL_MM2);
const rings = (polygons: readonly Polygon[]) => polygons.flatMap((polygon) => [polygon.outer, ...polygon.holes]);

/**
 * The whole course on the lid of the set's box, as a course guide draws it:
 * every fairway, green and water hazard where it lies, each hole numbered at
 * its tee, with the line of play from the tee to where the fairway starts.
 * Where the course leaves the ends of the lid bare, its scorecard goes there.
 *
 * Everything is engraving, and nothing is left to colour: the box is plain
 * wood. A fairway is a scored outline, a green a solid engraved dot, water an
 * outline ruled across with level lines, and a bunker, where it is large
 * enough to show, a small outline. No two of them touch.
 *
 * A mapped course is drawn as it lies, north at the top, or turned a quarter
 * if that fits the lid much better. An invented course has no ground to lie
 * on, so its holes are laid side by side in whichever arrangement draws them largest.
 */
export function composeCourseLid(course: CourseModel, area: LidContext, options: { showYardage?: boolean } = {}): LidArtwork {
  // The box is left as it comes off the sheet: all of it plain wood, the stock the fairway pieces are cut from. No dye.
  const materials = { lid: "frame", rim: "frame", box: "frame" };
  if (!course.holes.length) return { paints: [], engravings: [], materials };
  const numberSize = Math.min(NUMBER_MAX_MM, Math.max(NUMBER_MIN_MM, NUMBER_SIZE * Math.min(area.widthMm, area.heightMm)));
  // Room is kept all round for a number behind a tee at the very edge.
  const pad = numberSize * 1.3;
  const heightMm = Math.max(1, area.heightMm - 2 * pad);

  const arrangements = course.separate
    ? [1, 2, 3].filter((rows) => rows === 1 || rows < course.holes.length).flatMap((rows) => [routedHoles(course.holes, rows), quarterTurn(routedHoles(course.holes, rows))])
    : [course.holes, quarterTurn(course.holes)];
  // The first arrangement is the one to beat: for a mapped course, north at the top.
  const lead = course.separate ? 1 : TURN_GAIN;
  const fitted = (widthMm: number) => arrangements.map((holes) => ({ holes, ...scaleFor(holes, Math.max(1, widthMm), heightMm) })).reduce((kept, candidate, index) => (candidate.scale > kept.scale * (index === 1 ? lead : 1) ? candidate : kept));

  // A course about as wide as it is long leaves the ends of a long lid bare. They take its scorecard: the
  // first half of the holes at the left and the rest at the right, or a short course's in one block at the
  // left. Only if the map gives up little for it: a course that fills the lid keeps the lid.
  const half = Math.ceil(course.holes.length / 2);
  const halves = course.holes.length > 9 ? [course.holes.slice(0, half), course.holes.slice(half)] : [course.holes];
  const card = scorecard(halves, area.heightMm, options.showYardage === true && course.holes.every((hole) => hole.yards !== undefined));
  const alone = fitted(area.widthMm - 2 * pad);
  const cardsMm = card ? halves.length * (card.widthMm + CARD_INSET_MM + CARD_GAP_MM) : 0;
  const beside = card ? fitted(area.widthMm - 2 * pad - cardsMm) : undefined;
  const carded = card && beside && beside.scale >= CARD_COST * alone.scale ? { card, best: beside } : undefined;
  const best = carded?.best ?? alone;
  // The map has the middle between two blocks, and what is right of a single one.
  const mapX = carded && halves.length === 1 ? cardsMm / 2 : 0;
  const mapHalfMm = (area.widthMm - (carded ? cardsMm : 0)) / 2;
  const { extent, scale } = best;
  // Course space has north up; lid space has y down.
  const place: Transform = (point) => ({ x: mapX + (point.x - (extent.minX + extent.maxX) / 2) * scale, y: -(point.y - (extent.minY + extent.maxY) / 2) * scale });
  const holes = best.holes.map((hole) => mapHole(hole, place)).map((hole) => {
    if (hole.fairways.length || hole.par === 3) return hole;
    const path = walked(hole.centreline);
    const band = path.slice(Math.round(FAIRWAY_FROM * (path.length - 1)), Math.round(FAIRWAY_TO * (path.length - 1)) + 1);
    return { ...hole, fairways: strokeLines([band], FAIRWAY_HALF_M * scale) };
  });

  // Each kind of area is one shape for the whole course: a green or a fairway two holes share is drawn once.
  const apart = (polygons: Polygon[]) => offsetPolygons(polygons, AREA_GAP_MM);
  const greens = unionPolygons(holes.flatMap((hole) => hole.greens.map((green) => atLeast(green, GREEN_MIN_MM))));
  const bunkers = worthDrawing(clipPolygons(holes.flatMap((hole) => hole.bunkers.filter((bunker) => equalAreaRadius(bunker) >= BUNKER_MIN_MM)), apart(greens), "difference"));
  const fairways = worthDrawing(clipPolygons(holes.flatMap((hole) => hole.fairways), apart(unionPolygons(greens, bunkers)), "difference"));
  const water = worthDrawing(clipPolygons(holes.flatMap((hole) => hole.water), apart(unionPolygons(greens, bunkers, fairways)), "difference"));
  const coloured = unionPolygons(greens, bunkers, fairways, water);

  const engravings: LidArtwork["engravings"] = [];
  const stop = offsetPolygons(unionPolygons(greens, fairways), LINE_STOP_MM);
  const taken = offsetPolygons(coloured, numberSize * 0.45);
  const numbers: Point2D[] = [];
  const free = (point: Point2D) =>
    Math.abs(point.x - mapX) <= mapHalfMm - numberSize * 0.7 &&
    Math.abs(point.y) <= area.heightMm / 2 - numberSize * 0.6 &&
    !pointInPolygons(point, taken) &&
    numbers.every((other) => Math.hypot(other.x - point.x, other.y - point.y) > numberSize * 1.1);

  for (const hole of holes) {
    const tee = hole.centreline[0];
    if (!tee) continue;
    const path = walked(hole.centreline);
    // From the tee to where the mown grass starts: on a par 3, to the green.
    const reached = path.findIndex((point) => pointInPolygons(point, stop));
    const shown = (reached < 0 ? path : path.slice(0, reached)).filter((point) => Math.hypot(point.x - tee.x, point.y - tee.y) >= LINE_START_MM);
    if (shown.length >= 4) engravings.push({ id: `play-${hole.number}`, kind: "line", paths: [shown] });
    engravings.push({ id: `tee-${hole.number}`, kind: "fill", paths: [circle(tee, TEE_DOT_MM, 16)] });

    // The number goes behind the tee, or beside it when something is already there.
    const ahead = path.find((point) => Math.hypot(point.x - tee.x, point.y - tee.y) >= 2) ?? path.at(-1)!;
    const length = Math.hypot(ahead.x - tee.x, ahead.y - tee.y) || 1;
    const forward = { x: (ahead.x - tee.x) / length, y: (ahead.y - tee.y) / length };
    const reach = numberSize * 0.95;
    // Then the same three places half as far again: a tee on the shore of a lake has water behind it and to one side.
    const spots = [1, 1.5].flatMap((far) => [
      { x: tee.x - forward.x * reach * far, y: tee.y - forward.y * reach * far },
      { x: tee.x - forward.y * reach * far, y: tee.y + forward.x * reach * far },
      { x: tee.x + forward.y * reach * far, y: tee.y - forward.x * reach * far },
    ]);
    const at = spots.find(free) ?? spots[0]!;
    numbers.push(at);
    // Set on its middle: a figure stands about 0.7 of the em tall.
    engravings.push({ id: `number-${hole.number}`, kind: "fill", paths: rings(outlineText(String(hole.number), numberSize, at.x, at.y + 0.35 * numberSize)) });
  }

  const closed = (polygons: readonly Polygon[]) => rings(polygons).map((ring) => [...ring, ring[0]!]);
  const marks = unionPolygons(
    strokeLines(engravings.filter((engraving) => engraving.id.startsWith("play-")).flatMap((engraving) => engraving.paths), WAVE_CLEAR_MM),
    holes.flatMap((hole) => (hole.centreline[0] ? [{ outer: circle(hole.centreline[0], TEE_DOT_MM + WAVE_CLEAR_MM, 16), holes: [] }] : [])),
    numbers.map((at) => ({ outer: circle(at, numberSize * 0.6, 16), holes: [] })),
  );
  const pond = polygonBounds(water);
  const levels: Point2D[][] = [];
  for (let y = pond.minY + WAVE_GAP_MM / 2; y < pond.maxY; y += WAVE_GAP_MM) levels.push([{ x: pond.minX - 1, y }, { x: pond.maxX + 1, y }]);
  const shapes: LidArtwork["engravings"] = [
    { id: "fairways", kind: "line", paths: closed(fairways) },
    { id: "bunkers", kind: "line", paths: closed(bunkers) },
    { id: "water", kind: "line", paths: closed(water) },
    // The ruling stops short of a tee, a line of play or a number that lies over the water, so each can be read.
    { id: "water-waves", kind: "line", paths: water.length ? clipLines(levels, clipPolygons(offsetPolygons(water, -WAVE_INSET_MM), marks, "difference")).filter((wave) => Math.abs(wave.at(-1)!.x - wave[0]!.x) >= WAVE_MIN_MM) : [] },
    // Solid, so the eye finds where each hole ends.
    { id: "greens", kind: "fill", paths: rings(greens) },
  ];
  const cards = carded ? halves.flatMap((_, index) => carded.card.draw(index, index === 0 ? -area.widthMm / 2 + CARD_INSET_MM : area.widthMm / 2 - CARD_INSET_MM - carded.card.widthMm)) : [];
  return { paints: [], engravings: [...shapes.filter((shape) => shape.paths.length), ...engravings, ...cards], materials };
}
