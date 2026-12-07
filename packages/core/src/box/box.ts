import { clipLines, clipPolygons, evenOddPolygons, offsetPolygons, unionPolygons } from "../geometry/clip.ts";
import { polygonBounds, rectangle, simplifyPolygons, solid, translatePolygons } from "../geometry/shapes.ts";
import type { LayerRole, LidArtwork, LidContext } from "../module/contract.ts";
import type { PlanPiece, PlanWarning } from "../ornament/stack.ts";
import { missingCharacters, outlineText, textWidth } from "../text/outline.ts";
import type { Point2D, Polygon } from "../types.ts";

/** Room left round an ornament in its well, each side: enough to drop it in, too little for it to rattle. */
const CLEAR_MM = 1.5;
/** Room left over a full stack, under the lid. */
const HEADROOM_MM = 2;
/** A stack taller than this is split in two: a box wider than it is tall sits better on a shelf, and its lid has room for a picture. */
const MAX_STACK_MM = 100;
/** Stacks stand in one row, so this many is as wide as a box gets. */
const MAX_STACKS = 4;
/** A finger of a joint is about this many sheet thicknesses wide, and never narrower than this. */
const FINGER_THICKNESSES = 3;
const FINGER_MIN_MM = 8;
/** How far the lid stands out past the walls, and how round its corners are. The radius must cover the box's square corner under it. */
const LID_OVERHANG_MM = 2;
const LID_RADIUS_MM = 4;
/** The rim glued round the lid's face: its width on three sides, and along the foot, where the name is engraved. */
const RIM_MM = 7;
const RIM_FOOT_MM = 13;
const WINDOW_RADIUS_MM = 2;
/** Bare lid left between the rim and the artwork. */
const ART_MARGIN_MM = 3;
/** A scored line runs round the artwork this far inside the rim, as round a map. */
const NEAT_LINE_MM = 1.4;
/** The lip under the lid is this much smaller than the opening all round, so the lid lifts off without sticking. */
const LIP_CLEAR_MM = 0.3;
/** A divider stops this far under the lip. */
const DIVIDER_DROP_MM = 0.5;
/**
 * A finger or a tab is drawn this far into the body of its own piece. Shapes
 * that only share an edge are not always joined into one by a union; shapes
 * that overlap are. The overlap is inside the piece, so no outline moves.
 */
const LAP_MM = 0.01;
/** Lora's capitals stand about this much of the em above the baseline. */
const CAP = 0.7;
/** The name's capitals are this much of the foot's height, and the line at most this much of the window's width. */
const TITLE_CAP = 0.42;
const TITLE_WIDTH = 0.92;
/** How far an edge a module drew may be moved to give it fewer points. */
const POINT_TOLERANCE_MM = 0.02;

const LEVEL: Record<LayerRole, number> = { back: 0, frame: 1, accent: 2, rim: 3, crown: 4 };

/** What the box has to hold. */
export interface BoxContents {
  count: number;
  /** The space one ornament takes lying flat: hanger, and anything that hangs over its edge, included. */
  widthMm: number;
  heightMm: number;
  /** How thick one assembled ornament is. */
  eachMm: number;
}

/** The sizes of a box, before any piece is drawn: what a module needs to know to draw on the lid. */
export interface BoxLayout {
  /** Ornaments lie flat in stacks, side by side in one row. */
  stacks: number;
  perStack: number;
  /** The space inside: all the wells and the dividers between them, from the base to the top of the walls. */
  inner: { widthMm: number; depthMm: number; heightMm: number };
  /** Walls and base, without the lid. */
  outer: { widthMm: number; depthMm: number; heightMm: number };
  /** The lid's plate, which stands out a little past the walls. */
  lid: { widthMm: number; depthMm: number };
  /** The closed box from the table to the top of the lid's rim. */
  heightMm: number;
  /** The area of the lid a module may draw on. */
  art: LidContext;
}

/**
 * A piece of the box. Its outline is flat, as it is cut; `pose` says where it
 * stands in the assembled box, whose space is millimetres with x to the right,
 * y toward the front and z up, the origin at the back left corner on the table.
 *
 * A piece at (a, b) on its sheet is, in the box:
 * - `xy` (lying flat): at (x + a, y + b), from z up by the sheet's thickness;
 * - `xz` (a front or back wall): at (x + a, z − b), from y toward the front;
 * - `yz` (a side wall or a divider): at (y + a, z − b), from x to the right.
 */
export interface BoxPiece extends PlanPiece {
  pose: { plane: "xy" | "xz" | "yz"; x: number; y: number; z: number };
}

export interface BoxPlan {
  layout: BoxLayout;
  thicknessMm: number;
  /** Every piece to cut: base, walls, dividers, then the lid's lip, plate and rim. */
  pieces: BoxPiece[];
  /** The lid as it is seen from above, lower piece first: the plate with the artwork, and the rim. */
  lid: BoxPiece[];
  warnings: PlanWarning[];
}

/** What a set of planned ornaments needs of a box, at a sheet thickness. */
export function boxContents(plans: readonly { pieces: readonly PlanPiece[] }[], thicknessMm: number): BoxContents {
  let widthMm = 0;
  let heightMm = 0;
  let levels = 1;
  for (const plan of plans) {
    const cut = plan.pieces.filter((piece) => piece.polygons.length);
    if (!cut.length) continue;
    const bounds = polygonBounds(cut.flatMap((piece) => piece.polygons));
    widthMm = Math.max(widthMm, bounds.maxX - bounds.minX);
    heightMm = Math.max(heightMm, bounds.maxY - bounds.minY);
    levels = Math.max(levels, 1 + Math.max(...cut.map((piece) => LEVEL[piece.layer])));
  }
  return { count: plans.length, widthMm, heightMm, eachMm: levels * thicknessMm };
}

export function boxLayout(contents: BoxContents, thicknessMm: number): BoxLayout {
  const t = thicknessMm;
  const count = Math.max(1, contents.count);
  const each = Math.max(contents.eachMm, t);
  const stacks = Math.min(MAX_STACKS, Math.max(1, Math.ceil((count * each) / MAX_STACK_MM)));
  const perStack = Math.ceil(count / stacks);
  const inner = {
    widthMm: stacks * (contents.widthMm + 2 * CLEAR_MM) + (stacks - 1) * t,
    depthMm: contents.heightMm + 2 * CLEAR_MM,
    // The lid's lip hangs into the box by one thickness.
    heightMm: perStack * each + HEADROOM_MM + t,
  };
  const outer = { widthMm: inner.widthMm + 2 * t, depthMm: inner.depthMm + 2 * t, heightMm: inner.heightMm + t };
  const lid = { widthMm: outer.widthMm + 2 * LID_OVERHANG_MM, depthMm: outer.depthMm + 2 * LID_OVERHANG_MM };
  return {
    stacks,
    perStack,
    inner,
    outer,
    lid,
    heightMm: outer.heightMm + 2 * t,
    art: { widthMm: lid.widthMm - 2 * RIM_MM - 2 * ART_MARGIN_MM, heightMm: lid.depthMm - RIM_MM - RIM_FOOT_MM - 2 * ART_MARGIN_MM },
  };
}

/**
 * A joint's edge cut into an odd number of equal fingers. The two pieces that
 * meet there take them in turn: one the even ones, and so both ends, the other the odd.
 */
function fingers(from: number, to: number, thicknessMm: number): [number, number][] {
  const wanted = Math.max(FINGER_MIN_MM, FINGER_THICKNESSES * thicknessMm);
  let count = Math.max(1, Math.round((to - from) / wanted));
  if (count % 2 === 0) count -= 1;
  const width = (to - from) / count;
  return Array.from({ length: count }, (_, index) => [from + index * width, from + (index + 1) * width]);
}

const box = (minA: number, minB: number, maxA: number, maxB: number): Polygon => solid(rectangle(minA, minB, maxA, maxB));
const even = <T>(items: readonly T[]) => items.filter((_, index) => index % 2 === 0);
const odd = <T>(items: readonly T[]) => items.filter((_, index) => index % 2 === 1);
const roundedBox = (minA: number, minB: number, maxA: number, maxB: number, radius: number) => offsetPolygons(offsetPolygons([box(minA, minB, maxA, maxB)], -radius, "miter"), radius, "round");
const outlines = (polygons: readonly Polygon[]): Point2D[][] => polygons.flatMap((polygon) => [polygon.outer, ...polygon.holes]).map((ring) => [...ring, ring[0]!]);

export interface BoxOptions {
  /** Engraved along the foot of the lid's rim: the set's name. */
  title?: string;
  /** What the module drew for the lid, for the layout's `art` area. */
  artwork?: LidArtwork;
}

/**
 * A box for a set, from the same sheet as the ornaments.
 *
 * Base and four walls meet in finger joints. Every part of every joint belongs
 * to exactly one piece: the side walls have the corners, so each stands on the
 * table along its whole length. Between two stacks stands a divider, held by a
 * tab through the base and one through each long wall. Kerf is not applied
 * here; the export grows every outline by half of it, which is what makes the
 * joints tight.
 *
 * The lid lifts off. It is three layers: a lip that drops inside the walls and
 * keeps it in place, a plate that carries the module's artwork, and on that a
 * rim like a picture frame, with the set's name engraved along its foot.
 */
export function planBox(layout: BoxLayout, thicknessMm: number, options: BoxOptions = {}): BoxPlan {
  const t = thicknessMm;
  const { widthMm: w, depthMm: d, heightMm: h } = layout.outer;
  const materials = { lid: "box-lid", rim: "box-rim", box: "box", ...options.artwork?.materials };
  const warnings: PlanWarning[] = [];

  const piece = (id: string, name: string, material: string, polygons: Polygon[], pose: BoxPiece["pose"], layer: LayerRole = "back"): BoxPiece => ({ id, name, layer, kind: "plate", material, polygons, scores: [], fills: [], texts: [], paints: [], pose });
  /** A wall is worked out with z up and drawn with its top edge at the top of the sheet. */
  const upright = (polygons: Polygon[]): Polygon[] => {
    const turn = (ring: Point2D[]) => ring.map((point) => ({ x: point.x, y: h - point.y }));
    return polygons.map((polygon) => ({ outer: turn(polygon.outer), holes: polygon.holes.map(turn) }));
  };

  // The three kinds of joint, each split into fingers once and shared by the pieces that meet there.
  const upCorner = fingers(t, h, t);
  const alongFront = fingers(t, w - t, t);
  const alongSide = fingers(t, d - t, t);

  // Dividers: where each stands, and the tabs that hold it.
  const cell = (layout.inner.widthMm - (layout.stacks - 1) * t) / layout.stacks;
  const dividerAt = Array.from({ length: layout.stacks - 1 }, (_, index) => t + (index + 1) * cell + index * t);
  const dividerTop = h - t - DIVIDER_DROP_MM;
  const baseTab = Math.min(40, (d - 2 * t) / 3);
  const wallTab = Math.min(30, (dividerTop - t) / 3);
  const tabZ = (t + dividerTop) / 2;
  const slotsInBase = dividerAt.map((x) => box(x, d / 2 - baseTab / 2, x + t, d / 2 + baseTab / 2));
  const slotsInWall = dividerAt.map((x) => box(x, tabZ - wallTab / 2, x + t, tabZ + wallTab / 2));

  const base = clipPolygons(unionPolygons([
    box(t, t, w - t, d - t),
    ...even(alongFront).flatMap(([from, to]) => [box(from, 0, to, t + LAP_MM), box(from, d - t - LAP_MM, to, d)]),
    ...odd(alongSide).flatMap(([from, to]) => [box(0, from, t + LAP_MM, to), box(w - t - LAP_MM, from, w, to)]),
  ]), slotsInBase, "difference");
  // Front and back are one outline, as are left and right: the box is the same from either side.
  const longWall = upright(clipPolygons(unionPolygons([
    box(t, t, w - t, h),
    ...odd(upCorner).flatMap(([from, to]) => [box(0, from, t + LAP_MM, to), box(w - t - LAP_MM, from, w, to)]),
    ...odd(alongFront).map(([from, to]) => box(from, 0, to, t + LAP_MM)),
  ]), slotsInWall, "difference"));
  const sideWall = upright(unionPolygons([
    box(t, t, d - t, h),
    // The corners of the box, from the table up to the first finger.
    box(0, 0, t + LAP_MM, t + LAP_MM),
    box(d - t - LAP_MM, 0, d, t + LAP_MM),
    ...even(upCorner).flatMap(([from, to]) => [box(0, from, t + LAP_MM, to), box(d - t - LAP_MM, from, d, to)]),
    ...even(alongSide).map(([from, to]) => box(from, 0, to, t + LAP_MM)),
  ]));
  const divider = upright(unionPolygons([
    box(t, t, d - t, dividerTop),
    box(d / 2 - baseTab / 2, 0, d / 2 + baseTab / 2, t + LAP_MM),
    box(0, tabZ - wallTab / 2, t + LAP_MM, tabZ + wallTab / 2),
    box(d - t - LAP_MM, tabZ - wallTab / 2, d, tabZ + wallTab / 2),
  ]));

  // The lid, in its own space: the origin at its centre.
  const halfW = layout.lid.widthMm / 2;
  const halfD = layout.lid.depthMm / 2;
  const plate = roundedBox(-halfW, -halfD, halfW, halfD, LID_RADIUS_MM);
  const window = roundedBox(-halfW + RIM_MM, -halfD + RIM_MM, halfW - RIM_MM, halfD - RIM_FOOT_MM, WINDOW_RADIUS_MM);
  const lipHalfW = layout.inner.widthMm / 2 - LIP_CLEAR_MM;
  const lipHalfD = layout.inner.depthMm / 2 - LIP_CLEAR_MM;
  const centre = { x: w / 2, y: d / 2 };
  const lip = piece("lid-lip", "Lid lip", materials.box, roundedBox(-lipHalfW, -lipHalfD, lipHalfW, lipHalfD, WINDOW_RADIUS_MM), { plane: "xy", ...centre, z: h - t });
  const lid = piece("lid", "Lid", materials.lid, plate, { plane: "xy", ...centre, z: h });
  const rim = piece("lid-rim", "Lid rim", materials.rim, clipPolygons(plate, window, "difference"), { plane: "xy", ...centre, z: h + t }, "frame");

  // A fine line just inside the rim frames whatever is drawn, and a lid with nothing drawn on it.
  lid.scores.push(...outlines(roundedBox(-halfW + RIM_MM + NEAT_LINE_MM, -halfD + RIM_MM + NEAT_LINE_MM, halfW - RIM_MM - NEAT_LINE_MM, halfD - RIM_FOOT_MM - NEAT_LINE_MM, Math.max(0.5, WINDOW_RADIUS_MM - NEAT_LINE_MM))));

  // The module's artwork, moved from the middle of its area to where that area is on the lid, and trimmed to it.
  const artY = (RIM_MM - RIM_FOOT_MM) / 2;
  const area = [box(-layout.art.widthMm / 2, artY - layout.art.heightMm / 2, layout.art.widthMm / 2, artY + layout.art.heightMm / 2)];
  const placed = (ring: readonly Point2D[]) => ring.map((point) => ({ x: point.x, y: point.y + artY }));
  for (const paint of options.artwork?.paints ?? []) {
    const polygons = clipPolygons(translatePolygons(simplifyPolygons(paint.polygons, POINT_TOLERANCE_MM), 0, artY), area, "intersection");
    if (!polygons.length) continue;
    lid.paints.push({ id: paint.id, material: paint.material, polygons });
    lid.scores.push(...outlines(polygons));
  }
  for (const engraving of options.artwork?.engravings ?? []) {
    if (engraving.kind === "line") lid.scores.push(...clipLines(engraving.paths.map(placed), area));
    else lid.fills.push(...clipPolygons(evenOddPolygons(engraving.paths.map(placed)), area, "intersection"));
  }

  // The name, along the foot of the rim.
  const title = options.title?.trim();
  if (title) {
    const wanted = (TITLE_CAP * RIM_FOOT_MM) / CAP;
    const room = TITLE_WIDTH * (layout.lid.widthMm - 2 * RIM_MM);
    const sizeMm = Math.min(wanted, (wanted * room) / Math.max(textWidth(title, wanted), 1e-6));
    const y = halfD - RIM_FOOT_MM / 2 + (CAP * sizeMm) / 2;
    const letters = clipPolygons(outlineText(title, sizeMm, 0, y), rim.polygons, "intersection");
    rim.fills.push(...letters);
    if (letters.length) rim.texts.push({ id: "title", role: "title", text: title, x: 0, y, sizeMm, widthMm: textWidth(title, sizeMm), clipped: 0 });
    const missing = missingCharacters(title);
    if (missing.length) warnings.push({ code: "missing-glyphs", message: `The caption typeface has no ${missing.map((character) => `"${character}"`).join(", ")}, so ${missing.length > 1 ? "they were" : "it was"} left out of "${title}".`, values: { characters: missing.join(" "), text: title } });
  }

  const pieces = [
    piece("base", "Base", materials.box, base, { plane: "xy", x: 0, y: 0, z: 0 }),
    piece("back", "Back wall", materials.box, longWall, { plane: "xz", x: 0, y: 0, z: h }),
    piece("front", "Front wall", materials.box, longWall, { plane: "xz", x: 0, y: d - t, z: h }),
    piece("left", "Left wall", materials.box, sideWall, { plane: "yz", x: 0, y: 0, z: h }),
    piece("right", "Right wall", materials.box, sideWall, { plane: "yz", x: w - t, y: 0, z: h }),
    ...dividerAt.map((x, index) => piece(`divider-${index + 1}`, `Divider ${index + 1}`, materials.box, divider, { plane: "yz", x, y: 0, z: h })),
    lip,
    lid,
    rim,
  ];
  return { layout, thicknessMm: t, pieces, lid: [lid, rim], warnings };
}
