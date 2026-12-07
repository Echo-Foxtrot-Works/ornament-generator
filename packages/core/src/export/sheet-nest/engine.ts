/**
 * Sheet nesting: the shapes it works on, and the strip packer it drives.
 *
 * `@ornaments/nest-wasm` (sparrow) satisfies `StripEngine` structurally. Core
 * never imports that package: it is WebAssembly, loaded over the network, so
 * the studio's nest worker hands an engine in. `rectangleEngine` is the
 * in-core stand-in, and what every sheet is packed with until a search ran.
 *
 * A strip job fits every item into a strip `stripHeight` tall and as short as
 * possible along x. A placement maps an item's outline onto the strip as
 * `p' = R(rotationDeg) · p + (x, y)`; placed outlines lie inside
 * `[0, stripWidth] × [0, stripHeight]` and stay `spacing` apart.
 */
import type { Point2D } from "../../types.ts";

/** The sparrow solver, or the bounding-box packer that stands in for it. */
export type NestMethod = "sparrow" | "rectangles";

/** One rigid thing to place on a sheet. */
export interface NestPart {
  /** Unique within its job. */
  id: string;
  /** Said in an error, when a part cannot be placed. */
  label: string;
  /** An open ring, in the part's own millimetres, that contains every cut line of the part, kerf included. */
  outline: Point2D[];
  areaMm2: number;
  /** The turns the part may be given, in degrees. */
  orientationsDeg: number[];
}

/** Where a part lands: `sheetPoint = R(rotationDeg) · partPoint + (xMm, yMm)`, the origin at a sheet corner. */
export interface NestPlacement {
  partId: string;
  rotationDeg: number;
  xMm: number;
  yMm: number;
}

export interface NestSettings {
  sheetWidthMm: number;
  sheetHeightMm: number;
  /** Clear border around each sheet. */
  marginMm: number;
  /** Space between parts. */
  spacingMm: number;
  seed: number;
}

export interface NestSheet {
  placements: NestPlacement[];
  /** Length of stock the parts use along the sheet's width, margin included; the rest is offcut. */
  usedWidthMm: number;
  /** Packed by sparrow, or kept as bounding boxes because sparrow found nothing tighter. */
  method: NestMethod;
  /** A stand-in layout for parts the search has not reached yet. */
  provisional?: boolean;
}

/** Every part of one job laid out on stock sheets. */
export interface NestPlan {
  /** What the plan was made for (`nestJobKey`): a plan is used only for the job that has this key. */
  jobKey: string;
  engine: { name: NestMethod; sparrowRev?: string; jaguaVersion?: string };
  sheets: NestSheet[];
  /** False for a draft: a complete, valid layout the search may still improve. */
  final: boolean;
  elapsedMs: number;
}

export interface StripEngineItem {
  outline: [number, number][];
  orientationsDeg: number[];
}

export interface StripEngineJob {
  items: StripEngineItem[];
  stripHeight: number;
  spacing: number;
  timeLimitMs: number;
  /** Stop as soon as a layout this short is found. */
  targetWidth?: number;
  seed: number;
}

export interface StripEnginePlacement {
  index: number;
  rotationDeg: number;
  x: number;
  y: number;
}

export interface StripEngineResult {
  stripWidth: number;
  placements: StripEnginePlacement[];
}

export interface StripEngine {
  readonly name: NestMethod;
  readonly info?: { sparrowRev?: string; jaguaVersion?: string };
  /** Throws when the items cannot be laid out at all, e.g. one is taller than the strip. */
  pack(job: StripEngineJob): StripEngineResult | Promise<StripEngineResult>;
}

/**
 * Identifies what a plan was made for: the parts' shapes and the sheet they
 * go on. A plan is reused only on a match, so a changed design or sheet size
 * leaves an old plan unused instead of misplacing pieces.
 */
export function nestJobKey(parts: readonly NestPart[], settings: NestSettings, scope = ""): string {
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const text = JSON.stringify([
    scope,
    [settings.sheetWidthMm, settings.sheetHeightMm, settings.marginMm, settings.spacingMm, settings.seed],
    parts.map((part) => [part.id, part.orientationsDeg, part.outline.map((point) => [round(point.x), round(point.y)])]),
  ]);
  // Two differently salted 32-bit hashes: a plan is trusted on a match, so a collision matters here.
  return `nest1-${fnv1a(text)}${fnv1a(`#${text}`)}`;
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
