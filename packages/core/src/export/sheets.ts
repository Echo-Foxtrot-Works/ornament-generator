import { offsetPolygons } from "../geometry/clip.ts";
import { convexHull, polygonArea, polygonBounds, solid } from "../geometry/shapes.ts";
import type { ItemRef } from "../module/contract.ts";
import type { OrnamentPlan, PlanPiece } from "../ornament/stack.ts";
import type { Point2D, Polygon } from "../types.ts";
import { pieceGroup } from "./ornament-svg.ts";
import { nestJobKey, type NestMethod, type NestPart, type NestPlan, type NestSettings, type NestSheet } from "./sheet-nest/engine.ts";
import { rectangleSheets } from "./sheet-nest/plan-sheets.ts";
import { rigid, rotatedBounds, type RigidTransform } from "./sheet-nest/transform.ts";
import { fitsSheet, verifySheets } from "./sheet-nest/verify.ts";
import { creditElement, ENGRAVE_LINE, formatNumber, pathData, safeName, uniqueNames } from "./svg-primitives.ts";

/** Something to lay out on sheets: an ornament of the set, or the set's box. */
export interface SheetEntry {
  item: ItemRef;
  plan: Pick<OrnamentPlan, "pieces">;
  /**
   * Pack each piece on its own instead of keeping those of one material in a
   * row: for a box, whose panels side by side would be wider than any sheet.
   * Such a piece may also be turned a quarter to fit; an ornament's are only
   * ever turned half a turn, so the grain runs the same way on every one.
   */
  separate?: boolean;
}

/** One ornament of a set, planned. */
export interface SetEntry extends SheetEntry {
  plan: OrnamentPlan;
}

export interface SheetOptions {
  kerfMm: number;
  /** The stock the set is cut from. */
  sheetWidthMm: number;
  sheetHeightMm: number;
  /** Clear border around each sheet. */
  marginMm?: number;
  /** Space between pieces. */
  gapMm?: number;
  /** A credit the data's licence requires, written into every sheet as its description. */
  credit?: string;
}

export interface Sheet {
  /** Every piece on a sheet shares a material, so each sheet is one colour of stock. */
  material: string;
  /** 1-based, within the material. */
  index: number;
  /**
   * What to call the file, e.g. "light-green-2.svg": unique within the set,
   * which the material's name alone is not once it is made safe for a file
   * system ("Light Green" and "light-green" are two materials and one name).
   */
  fileName: string;
  widthMm: number;
  heightMm: number;
  /** True when a piece is bigger than the stock, so the sheet was enlarged to hold it. */
  oversized: boolean;
  pieceCount: number;
  /** How the pieces were arranged: by the nesting search, or by their bounding boxes. */
  method: NestMethod;
  /** True when the arrangement is one a nesting search handed in, whatever it found. */
  searched: boolean;
  svg: string;
}

/** One material's pieces as a nesting job: what a search is run on, and what its plan is matched to. */
export interface SheetJob {
  material: string;
  /** A plan is used for this material only while it carries this key. */
  jobKey: string;
  settings: NestSettings;
  parts: NestPart[];
}

const LABEL_HEIGHT_MM = 4;
const STROKE_MM = 0.1;
/** A set's pieces keep their grain; a box's panels are plain and may lie either way. */
const TURNS = { kept: [0, 180], free: [0, 90, 180, 270] };

// Seven-segment digits, in a box 0.5 wide and 1 tall: no font needed to mark which ornament a cluster belongs to.
const SEGMENTS: Record<string, readonly [number, number, number, number]> = {
  a: [0, 0, 0.5, 0], b: [0.5, 0, 0.5, 0.5], c: [0.5, 0.5, 0.5, 1], d: [0, 1, 0.5, 1], e: [0, 0.5, 0, 1], f: [0, 0, 0, 0.5], g: [0, 0.5, 0.5, 0.5],
};
const DIGITS = ["abcdef", "bc", "abged", "abgcd", "fgbc", "afgcd", "afgedc", "abc", "abcdefg", "abfgcd"];

/** A number in seven-segment digits, its top-left corner at the origin: the strokes to score and the width used. */
function numberStrokes(value: number, height: number): { strokes: [Point2D, Point2D][]; width: number } {
  const advance = height * 0.8;
  const digits = [...String(value)];
  const strokes = digits.flatMap((digit, position) => [...(DIGITS[Number(digit)] ?? "")].map((segment): [Point2D, Point2D] => {
    const [x1, y1, x2, y2] = SEGMENTS[segment]!;
    const left = position * advance;
    return [{ x: left + x1 * height, y: y1 * height }, { x: left + x2 * height, y: y2 * height }];
  }));
  return { strokes, width: digits.length * advance - height * 0.3 };
}

const movedPolygon = (polygon: Polygon, move: (point: Point2D) => Point2D): Polygon => ({ outer: polygon.outer.map(move), holes: polygon.holes.map((hole) => hole.map(move)) });

/** A piece with everything that is cut, scored or engraved on it moved. */
function movedPiece(piece: PlanPiece, move: (point: Point2D) => Point2D): PlanPiece {
  return { ...piece, polygons: piece.polygons.map((polygon) => movedPolygon(polygon, move)), fills: piece.fills.map((polygon) => movedPolygon(polygon, move)), scores: piece.scores.map((line) => line.map(move)) };
}

/**
 * The pieces of one ornament that share a material, laid in a row: the unit
 * that is placed on a sheet, and so one part to the nesting search. It is laid
 * out about its own origin; `render` puts it where a placement says.
 */
interface Cluster {
  part: NestPart;
  pieceCount: number;
  /** `names` hands out the ids of the sheet the cluster lands on. */
  render(placement: RigidTransform, names: (name: string) => string): string;
}

/** `owner` is the ornament's name in ids: its item id made safe, and unique within the set. */
function cluster(id: string, label: string, owner: string, number: number, pieces: PlanPiece[], turns: number[], options: Required<Omit<SheetOptions, "credit">>): Cluster {
  // Loose pieces of different ornaments look alike once cut, so each cluster of them carries its ornament's number.
  const mark = pieces.some((piece) => piece.kind === "loose") ? numberStrokes(number, LABEL_HEIGHT_MM) : undefined;
  // What the laser's cut takes up: each outline grown by half the kerf.
  const cuts = pieces.map((piece) => offsetPolygons(piece.polygons, options.kerfMm / 2, "miter"));
  let cursor = mark ? mark.width + options.gapMm : 0;
  const offsets = cuts.map((cut) => {
    const box = polygonBounds(cut);
    const offset = { x: cursor - box.minX, y: -box.minY };
    cursor += box.maxX - box.minX + options.gapMm;
    return offset;
  });
  // The search is given the hull. Jagua-rs takes one polygon per part and no holes, and these
  // parts are near enough convex (a disc, a plate, a row of small pieces) for it to cost little.
  const outline = convexHull([
    ...(mark ? [{ x: 0, y: 0 }, { x: mark.width, y: 0 }, { x: mark.width, y: LABEL_HEIGHT_MM }, { x: 0, y: LABEL_HEIGHT_MM }] : []),
    ...cuts.flatMap((cut, index) => cut.flatMap((polygon) => polygon.outer.map((point) => ({ x: point.x + offsets[index]!.x, y: point.y + offsets[index]!.y })))),
  ]);
  return {
    part: { id, label, outline, areaMm2: polygonArea([solid(outline)]), orientationsDeg: turns },
    pieceCount: pieces.length,
    render: (placement, names) => {
      const place = rigid(placement);
      // Asked for first, as it is written first: ids are handed out in the order of the file.
      const number = mark ? `<g id="${names(`${owner}-${safeName(pieces[0]!.material, "material")}-label`)}">${mark.strokes.map((stroke) => `<path d="${pathData(stroke.map(place))}" ${ENGRAVE_LINE} stroke-width="${STROKE_MM}"/>`).join("")}</g>` : "";
      // Coordinates stay absolute, with no transform on the group, so an importer cannot misplace a turned piece.
      const groups = pieces.map((piece, index) => pieceGroup(movedPiece(piece, (point) => place({ x: point.x + offsets[index]!.x, y: point.y + offsets[index]!.y })), options.kerfMm, 0, 0, `${owner}-`, names));
      return number + groups.join("");
    },
  };
}

interface MaterialJob extends SheetJob {
  clusters: Map<string, Cluster>;
  /** Clusters no sheet of this stock can hold: each gets an enlarged sheet to itself. */
  oversized: Cluster[];
}

function materialJobs(entries: readonly SheetEntry[], sheetOptions: SheetOptions): MaterialJob[] {
  const options = { marginMm: 3, gapMm: 2, ...sheetOptions };
  const settings: NestSettings = { sheetWidthMm: options.sheetWidthMm, sheetHeightMm: options.sheetHeightMm, marginMm: options.marginMm, spacingMm: options.gapMm, seed: 1 };
  // Names are made unique once for the set, in its own order, so a piece is called the same on every sheet
  // and two ornaments whose ids read alike once made safe (or not at all: "ornament") stay apart.
  const ownerNames = uniqueNames();
  const owners = entries.map((entry) => ownerNames(safeName(entry.item.id)));
  const materials = [...new Set(entries.flatMap((entry) => entry.plan.pieces.filter((piece) => piece.polygons.length).map((piece) => piece.material)))];

  return materials.map((material) => {
    const all = entries.flatMap((entry, index) => {
      const pieces = entry.plan.pieces.filter((piece) => piece.material === material && piece.polygons.length);
      const groups = entry.separate ? pieces.map((piece) => [piece]) : pieces.length ? [pieces] : [];
      return groups.map((group, position) => cluster(`${owners[index]!}/${position + 1}`, `${entry.item.label}: ${group.map((piece) => piece.name).join(", ")}`, owners[index]!, index + 1, group, entry.separate ? TURNS.free : TURNS.kept, options));
    });
    const fitting = all.filter((unit) => fitsSheet(unit.part, settings));
    const parts = fitting.map((unit) => unit.part);
    return { material, settings, parts, jobKey: nestJobKey(parts, settings, material), clusters: new Map(fitting.map((unit) => [unit.part.id, unit])), oversized: all.filter((unit) => !fitting.includes(unit)) };
  });
}

/**
 * The set as nesting jobs, one per material. A search (`planSheets`) run on a
 * job gives a `NestPlan`; handed to `materialSheets`, it is what that
 * material's sheets are drawn from, for as long as the pieces and the stock
 * are the ones it was made for.
 */
export function sheetJobs(entries: readonly SheetEntry[], sheetOptions: SheetOptions): SheetJob[] {
  return materialJobs(entries, sheetOptions).filter((job) => job.parts.length).map(({ material, jobKey, settings, parts }) => ({ material, jobKey, settings, parts }));
}

/** Whether any piece is larger than the stock inside its margin, whichever way it may be turned: it would get an enlarged sheet. */
export function exceedsSheet(entries: readonly SheetEntry[], sheetOptions: SheetOptions): boolean {
  return materialJobs(entries, sheetOptions).some((job) => job.oversized.length > 0);
}

/**
 * Every piece of a set, sorted onto sheets by material, so each colour of
 * stock is cut, or stained, once for the whole set.
 *
 * Without a plan the pieces are packed by their bounding boxes, largest
 * first: instant, and close to tight for plates. With the plan of a nesting
 * search for a material (see `sheetJobs`), its sheets are drawn from that. A
 * plan made for other pieces or another stock size is ignored, and one that
 * does not pass `verifySheets` is too.
 *
 * On a sheet, as in `ornamentSvg`, engraving comes before cutting within each
 * piece rather than across the file: a piece stays one root group, and cutting
 * one piece free does not move its neighbours.
 */
export function materialSheets(entries: readonly SheetEntry[], sheetOptions: SheetOptions, plans: readonly NestPlan[] = []): Sheet[] {
  const fileNames = uniqueNames();
  return materialJobs(entries, sheetOptions).flatMap((job) => {
    const { material, settings } = job;
    const fileStem = fileNames(safeName(material, "material"));
    const plan = plans.find((candidate) => candidate.jobKey === job.jobKey && !verifySheets(job.parts, candidate.sheets, settings).length);
    const layout: readonly NestSheet[] = plan?.sheets ?? (job.parts.length ? rectangleSheets(job.parts, settings) : []);
    const order = new Map(job.parts.map((part, index) => [part.id, index]));

    const drawn = layout.map((sheet) => {
      const names = uniqueNames();
      // In the set's order, whatever order the search placed them in: the same set always gives the same file.
      const placements = [...sheet.placements].sort((left, right) => order.get(left.partId)! - order.get(right.partId)!);
      const units = placements.map((placement) => ({ unit: job.clusters.get(placement.partId)!, placement }));
      return {
        width: settings.sheetWidthMm,
        height: settings.sheetHeightMm,
        oversized: false,
        method: sheet.method,
        pieceCount: units.reduce((sum, { unit }) => sum + unit.pieceCount, 0),
        content: units.map(({ unit, placement }) => unit.render({ rotationDeg: placement.rotationDeg, x: placement.xMm, y: placement.yMm }, names)).join(""),
      };
    });
    // The stock is too small for these: each is drawn alone, on a sheet as large as it needs.
    const enlarged = job.oversized.map((unit) => {
      const bounds = rotatedBounds(unit.part.outline, 0);
      return {
        width: Math.max(settings.sheetWidthMm, bounds.maxX - bounds.minX + 2 * settings.marginMm),
        height: Math.max(settings.sheetHeightMm, bounds.maxY - bounds.minY + 2 * settings.marginMm),
        oversized: true,
        method: "rectangles" as const,
        pieceCount: unit.pieceCount,
        content: unit.render({ rotationDeg: 0, x: settings.marginMm - bounds.minX, y: settings.marginMm - bounds.minY }, uniqueNames()),
      };
    });

    return [...drawn, ...enlarged].map((sheet, index): Sheet => ({
      material,
      index: index + 1,
      // The sheet number comes last, so two stems can never spell one file between them.
      fileName: `${fileStem}-${index + 1}.svg`,
      widthMm: sheet.width,
      heightMm: sheet.height,
      oversized: sheet.oversized,
      pieceCount: sheet.pieceCount,
      method: sheet.method,
      searched: plan !== undefined && !sheet.oversized,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${formatNumber(sheet.width)}mm" height="${formatNumber(sheet.height)}mm" viewBox="0 0 ${formatNumber(sheet.width)} ${formatNumber(sheet.height)}">${creditElement(sheetOptions.credit)}${sheet.content}</svg>`,
    }));
  });
}
