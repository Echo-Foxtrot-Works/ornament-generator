import { clipLines, clipPolygons, offsetPolygons, outlineText, polygonArea, polygonBounds, rectangle, ringCentroid, solid, strokeLines, unionPolygons, type Bounds, type DesignEngraving, type DesignRegion, type DesignText, type FrameContext, type OrnamentDesign, type Point2D, type Polygon, textWidth } from "@ornaments/core";
import type { HoleModel } from "../model.ts";
import { fitHole } from "./fit.ts";
import { flag, nearestCentre, trees, type ComposeOptions } from "./hole.ts";

/** The least rough left showing between the hole and the rim, as a fraction of the window's height, and in millimetres. */
const ROUGH = 0.035;
const ROUGH_MIN_MM = 2.5;
/** How much each side of a fairway is widened, as a fraction of the window's height. */
const FAIRWAY_GROW = 0.03;
/** Half the width of the path that joins tee, fairway and green into one opening. */
const PATH_HALF_MM = 2;
/** Bare wood left between two areas to be coloured that would otherwise touch or cross: wide enough to keep one marker out of the other. */
const AREA_GAP_MM = 0.6;
/** Fairway left showing around the green, the tee and each hazard, inside the opening. */
const APRON_MM = 1.2;
/** A patch of the join between tee and fairway smaller than this, in square millimetres, is left as fairway: too small to colour. */
const CARRY_MIN_MM2 = 1.5;
/** The mown rough's outline keeps this far inside the window's edge, and this far off whatever is glued on the back plate. */
const MOWN_EDGE_MM = 1.2;
const MOWN_CLEAR_MM = 0.6;
/** Mown rough left showing round the hole even where the map draws its edge tight against the fairway. */
const MOWN_MARGIN_MM = 1.5;
/** Trees stand at least this far outside the mown rough. */
const MOWN_TREES_MM = 1.6;
/** A cart path is scored in dashes of this length with this much between them, and trees keep this far off it. */
const PATH_DASH_MM = 1.3;
const PATH_GAP_MM = 0.8;
const PATH_TREES_MM = 1.4;
/** The em of the panel's engraved lines, as a fraction of the window's height. */
const LINE_SIZE = 0.05;
/**
 * The hole's number is the bold thing on the ornament: cut-out letters set as
 * wide as this much of the window, on a banner that follows their outline
 * and runs out past the ornament's edge. Its em is capped at this much of the
 * window's height, so the hole keeps most of the face.
 */
const HERO_WIDTH = 1.02;
/** On a shape that is not round the banner sits where the body is at its full width, so the letters may be set wider, as far as their height allows. */
const HERO_WIDTH_STRAIGHT = 1.3;
const HERO_MAX_SIZE = 0.25;
/** On a round ornament the banner's lower edge sits this far down the window's radius: at the very foot, where the circle is far narrower than the words. */
const HERO_DROP = 1;
/** The line along the top of the rim: its em as a fraction of the ring's width, the space added between its letters as a fraction of the em, and how far round from the top it may run each way, in radians. */
const RIM_TEXT_SIZE = 0.62;
const RIM_TEXT_TRACKING = 0.05;
const RIM_TEXT_REACH = 1.1;
/** The letters are fattened by this much of their em, to be bolder against the engraved ground. */
const HERO_BOLD = 0.012;
/** How far the banner shows round the letters, as a fraction of their em, and the least it may be in millimetres. */
const BANNER_SHADOW = 0.075;
const BANNER_SHADOW_MIN_MM = 2.2;
/** Lora's capitals stand about this much of the em above the baseline, and its descenders hang this much below. */
const CAP = 0.7;
const DESCENT = 0.25;
/** The panel's line sits where the window is still this much of its full width: some way up a disc, at the foot of an arch. */
const PANEL_FLOOR_WIDTH = 0.5;
/**
 * The hole's number, engraved small on the back plate and on the frame plate so the two can be matched
 * when a set's pieces are sorted: its em at most, the least worth engraving, how far below the seam it
 * starts (a hazard's piece may reach a millimetre past the seam), and how far it keeps inside the plaque's lower edge.
 */
const MARK_SIZE_MM = 5;
const MARK_MIN_MM = 2;
const MARK_BELOW_SEAM_MM = 1.2;
const MARK_INSIDE_PLAQUE_MM = 0.8;
/** The smallest the hole is drawn to bring it inside the rim, as a fraction of the room it is first given. */
const SMALLEST_FIT = 0.5;

/** A line cut into dashes of `dash` with `gap` between them, measured along it. A last piece too short to see is left out. */
function dashed(path: Point2D[], dash: number, gap: number): Point2D[][] {
  const pieces: Point2D[][] = [];
  let current: Point2D[] = [path[0]!];
  let left = dash;
  let drawing = true;
  for (let index = 1; index < path.length; index += 1) {
    let from = path[index - 1]!;
    const to = path[index]!;
    let length = Math.hypot(to.x - from.x, to.y - from.y);
    while (length > left) {
      from = { x: from.x + ((to.x - from.x) * left) / length, y: from.y + ((to.y - from.y) * left) / length };
      length -= left;
      if (drawing) pieces.push([...current, from]);
      drawing = !drawing;
      current = [from];
      left = drawing ? dash : gap;
    }
    left -= length;
    if (drawing) current.push(to);
  }
  if (drawing && current.length >= 2 && dash - left >= dash / 3) pieces.push(current);
  return pieces;
}

/**
 * One hole built up on a standard ornament, under its number on a plaque too
 * wide for the ornament to hold.
 *
 * Three levels, each glued flat on the one below:
 *
 * - Back plate, the rough: the whole body, with trees engraved where it shows.
 *   Where the map has the hole's mown rough, its edge is scored on this plate
 *   and the trees stand outside it: the hole then has the outline it has on
 *   the ground, not only its fairway's.
 * - On it, at one level: the frame plate, which is the ring and a panel across
 *   the foot, and inside the ring the hole itself, one piece of bare wood:
 *   tee, fairway and green joined along the line of play, with every hazard.
 *   The green, the tee, the bunkers and the water are not pieces. Each is an
 *   outline scored on that one, to be coloured in with a marker. So is the
 *   strip that joins the tee to the fairway where the map has rough between
 *   them: it is coloured as rough.
 * - On that: the plaque. The plaque is one
 *   piece of plain wood in the shape of the words "Hole 7", lying across the
 *   panel and out past the edge of the ornament. Its face is engraved all
 *   over but for the letters, which stand bare, with a scored line round each
 *   to give it a clean edge. Nothing is cut out and nothing small is glued.
 *
 * The course name, par and length are engraved in one line on the frame
 * plate: round the top of the ring on a round ornament, on the panel under
 * the plaque on any other. Every hole of a set comes out the same shape and
 * hangs the same way; only the number and the hole differ.
 *
 * Which is why the back plate and the frame plate each carry the hole's
 * number, engraved small where nothing shows it once the ornament is glued:
 * on the back plate under the panel, and on the panel under the plaque. A
 * set is cut by material, so eighteen backs and eighteen rings come off the
 * machine in two piles, and without it nothing says which belong together.
 */
export function composeLayeredHole(hole: HoleModel, options: ComposeOptions, frame: FrameContext): OrnamentDesign {
  const window = polygonBounds(frame.window);
  const height = window.maxY - window.minY;
  const width = window.maxX - window.minX;
  const centreX = (window.minX + window.maxX) / 2;
  const rough = Math.max(ROUGH_MIN_MM, ROUGH * height);

  // The hero: "Hole 7", left bare on an engraved plaque of plain wood that runs out over the edge of the ornament.
  const hero = `Hole ${hole.number}`;
  // A disc or a bauble: the window is a circle. There the banner goes to the foot, where the circle is narrower
  // than the words, and the details follow the top of the rim. On any other shape they are a straight line under the banner.
  const radius = width / 2;
  const centreY = (window.minY + window.maxY) / 2;
  const round = Math.abs(width - height) < 0.01 * width && Math.abs(polygonArea(frame.window) / (Math.PI * radius * radius) - 1) < 0.01;

  const heroSize = Math.min(HERO_MAX_SIZE * height, ((round ? HERO_WIDTH : HERO_WIDTH_STRAIGHT) * width) / textWidth(hero, 1));
  const shadow = Math.max(BANNER_SHADOW_MIN_MM, BANNER_SHADOW * heroSize);

  const details = [options.title.trim(), `Par ${hole.par}`, ...(options.showYardage && hole.yards ? [`${hole.yards} yds`] : [])].filter(Boolean).join(" · ");
  const across = (y: number) => clipLines([[{ x: window.minX - 1, y }, { x: window.maxX + 1, y }]], frame.window).reduce((total, line) => total + Math.abs(line.at(-1)!.x - line[0]!.x), 0);
  let heroBaselineY: number;
  const lines: { id: string; role: "caption"; text: string; sizeMm: number; y: number }[] = [];
  const rimText: Point2D[][] = [];
  if (round) {
    heroBaselineY = centreY + HERO_DROP * radius - shadow;
    // Along the top of the rim, centred under the hanger, letters standing outward: the banner has the
    // foot of the ornament to itself. A line too long for the arc it may use is set smaller.
    const ringMid = radius + frame.ringWidthMm / 2;
    const advances = (sizeMm: number) => [...details].map((character) => textWidth(character, sizeMm) + RIM_TEXT_TRACKING * sizeMm);
    const natural = RIM_TEXT_SIZE * frame.ringWidthMm;
    const length = advances(natural).reduce((total, advance) => total + advance, 0);
    const sizeMm = Math.min(natural, (natural * 2 * RIM_TEXT_REACH * ringMid) / length);
    const baseline = ringMid - (CAP * sizeMm) / 2;
    const steps = advances(sizeMm);
    let along = -steps.reduce((total, advance) => total + advance, 0) / 2;
    [...details].forEach((character, index) => {
      const angle = (along + steps[index]! / 2) / baseline;
      along += steps[index]!;
      const foot = { x: centreX + baseline * Math.sin(angle), y: centreY - baseline * Math.cos(angle) };
      // The letter's own x runs clockwise along the rim and its y toward the middle: at the very top that is the page as it lies.
      const turn = (point: Point2D) => ({ x: foot.x + point.x * Math.cos(angle) - point.y * Math.sin(angle), y: foot.y + point.x * Math.sin(angle) + point.y * Math.cos(angle) });
      for (const polygon of outlineText(character, sizeMm, 0, 0)) rimText.push(...[polygon.outer, ...polygon.holes].map((ring) => ring.map(turn)));
    });
  } else {
    // One line, because every millimetre the words take is taken from the hole. It ends where the window is
    // still wide enough to hold it.
    const pad = 0.02 * height;
    const sizeMm = LINE_SIZE * height;
    const block = shadow + CAP * heroSize + shadow + pad + CAP * sizeMm + DESCENT * sizeMm;
    let floor = window.maxY - 0.5;
    while (floor > window.minY + block && across(floor) < PANEL_FLOOR_WIDTH * width) floor -= 0.5;
    heroBaselineY = floor - block + shadow + CAP * heroSize;
    lines.push({ id: "details", role: "caption", text: details, sizeMm, y: floor - DESCENT * sizeMm });
  }

  // Fattened a little. They are not cut out: they are the part of the plaque left bare.
  const letters = offsetPolygons(outlineText(hero, heroSize, centreX, heroBaselineY), HERO_BOLD * heroSize);
  // The plaque: the letters grown into one shape with no holes, its notches closed so it reads as a band and not as fat letters.
  const close = shadow;
  // A bar through the lower half of the line ties the words together across the space between them: without it
  // "Hole" and "7" can come out as two plaques.
  const span = polygonBounds(letters);
  const bar = [solid(rectangle(span.minX, heroBaselineY - (CAP * heroSize) / 2, span.maxX, heroBaselineY))];
  const banner = offsetPolygons(offsetPolygons(unionPolygons(letters, bar), shadow + close), -close).map((polygon) => solid(polygon.outer));
  // The frame plate's panel starts halfway down the letters, behind the plaque, so rough runs right up to the plaque's top edge.
  const seam = heroBaselineY - (CAP * heroSize) / 2;
  // The number that pairs the back plate with the frame plate: in the middle, between the seam and the plaque's
  // lower edge, where the plaque is solid from side to side. There the frame plate covers the back plate, as panel
  // or as ring, and the plaque covers the frame plate.
  const markTop = seam + MARK_BELOW_SEAM_MM;
  const markFoot = heroBaselineY + shadow - MARK_INSIDE_PLAQUE_MM;
  const markSize = Math.min(MARK_SIZE_MM, (markFoot - markTop) / CAP);
  const mark = markSize >= MARK_MIN_MM ? outlineText(String(hole.number), markSize, centreX, (markTop + markFoot) / 2 + (CAP * markSize) / 2) : [];

  // Where the rough shows: the window above the panel, its corners eased. All of the hole goes inside it,
  // with some rough to spare.
  const ease = Math.min(3, height * 0.04);
  const view = offsetPolygons(offsetPolygons(clipPolygons(frame.window, [solid(rectangle(window.minX - 1, window.minY - 1, window.maxX + 1, seam))], "intersection"), -ease, "miter"), ease);
  // The hole itself keeps clear of the ring, and stays above the plaque: not down beside it, where the letters' tops leave gaps.
  const field = clipPolygons(offsetPolygons(view, -rough), [solid(rectangle(window.minX - 1, window.minY - 1, window.maxX + 1, polygonBounds(banner).minY - rough))], "intersection");
  const within = (polygons: Polygon[]) => clipPolygons(polygons, field, "intersection");
  // A hazard is not held to that line. A lake that runs on past the tee runs on under the plaque, down to
  // where the plaque is solid from side to side, rather than stopping at a straight edge just short of it.
  const reach = clipPolygons(offsetPolygons(frame.window, -rough), [solid(rectangle(window.minX - 1, window.minY - 1, window.maxX + 1, seam + 1))], "intersection");
  const withinReach = (polygons: Polygon[]) => clipPolygons(polygons, reach, "intersection");
  const cuttable = (polygons: Polygon[]) => offsetPolygons(offsetPolygons(polygons, -frame.minFeatureMm / 2), frame.minFeatureMm / 2);

  /** The hole fitted into `box`: where its parts land, the shape they make together, and how much of that is outside the field. */
  const place = (box: Bounds) => {
    const fitted = fitHole(hole, box);
    const tee = fitted.centreline[0];
    const pin = fitted.centreline.at(-1);
    const teeAt = tee ? (nearestCentre(fitted.tees, tee) ?? tee) : undefined;
    const greenAt = pin ? (nearestCentre(fitted.greens, pin) ?? pin) : undefined;
    // Tee, fairway and green, each with a little fairway round it, joined along the line of play where
    // the fairway does not join them, as on a par 3.
    const path: Point2D[][] = teeAt && greenAt ? [[teeAt, ...fitted.centreline, greenAt]] : [];
    const mapped = unionPolygons(offsetPolygons(fitted.fairways, FAIRWAY_GROW * height), offsetPolygons([...fitted.greens, ...fitted.tees], APRON_MM));
    const join = strokeLines(path, PATH_HALF_MM);
    const played = unionPolygons(mapped, join);
    return { fitted, played, mapped, join, spilt: polygonArea(clipPolygons(played, field, "difference")) };
  };

  // The window is round or pointed where the fitting box is square, and small things are drawn larger than
  // life, so a green in a corner of the box can lie under the rim. Draw the hole a little smaller, toward the
  // foot of the room it has, until all of it shows. The first size that works is the largest tried.
  const room = polygonBounds(field);
  // Shrunk toward the bottom middle, where the tee stands by the banner and every shape is at its widest.
  // Not from the very foot: a tee drawn larger than life spills there too, and must be able to draw back.
  const middle = { x: (room.minX + room.maxX) / 2, y: room.maxY - 0.2 * (room.maxY - room.minY) };
  const boxAt = (scale: number): Bounds => ({
    minX: middle.x + (room.minX + APRON_MM - middle.x) * scale,
    maxX: middle.x + (room.maxX - APRON_MM - middle.x) * scale,
    minY: middle.y + (room.minY + APRON_MM - middle.y) * scale,
    maxY: middle.y + (room.maxY - APRON_MM - middle.y) * scale,
  });
  let placed = place(boxAt(1));
  for (let scale = 0.95; placed.spilt > 0.05 && scale >= SMALLEST_FIT - 1e-9 && field.length; scale -= 0.05) placed = place(boxAt(scale));
  const { fitted, played, mapped, join } = placed;

  // Hazards may lie in the fairway or beside it, but their outlines keep off the green and the tee.
  const raised = offsetPolygons([...fitted.greens, ...fitted.tees], AREA_GAP_MM);
  const hazard = (polygons: Polygon[]) => cuttable(clipPolygons(withinReach(polygons), raised, "difference"));
  const bunkers = hazard(fitted.bunkers);
  // Where sand and water meet, as they do once small bunkers are drawn larger than life, the bunker keeps
  // its shape and the water is drawn round it, a little apart: one outline through the other would leave
  // a patch nobody could say how to colour.
  const water = cuttable(clipPolygons(hazard(fitted.water), offsetPolygons(bunkers, AREA_GAP_MM), "difference"));
  const greens = within(fitted.greens);
  const tees = within(fitted.tees);
  // The one piece of the hole: tee, fairway and green, and every hazard with a margin of its own, so that
  // all that is to be coloured lies on bare wood and none of it on the dyed rough. No holes in it.
  // Where a hazard goes under the plaque the piece goes with it, and the frame plate is cut back to let it.
  const ground = withinReach(cuttable(unionPolygons(within(played), offsetPolygons([...water, ...bunkers], APRON_MM))).map((polygon) => solid(polygon.outer)));
  // The join is wood the map does not have: the ground a ball is carried over from the tee to where the
  // fairway starts, which is rough. The piece needs it, to be one piece, so it is marked to be coloured as
  // rough, and with the dyed back plate round it the fairway keeps the outline it has on the ground.
  // It keeps as far off the tee, the green and each hazard as the fairway showing round them is wide.
  const carry = cuttable(clipPolygons(clipPolygons(join, ground, "intersection"), unionPolygons(mapped, offsetPolygons([...water, ...bunkers], APRON_MM)), "difference")).filter((polygon) => polygonArea([polygon]) >= CARRY_MIN_MM2);
  // What the plaque lies on: the frame plate carried across the foot of the window, from halfway down the
  // letters. The planner trims it to the body.
  // Above that line it follows the plaque's own shape, drawn in a little so no red shows past it: the upper
  // half of the plaque would otherwise stand over the rough with nothing under it.
  const panel = unionPolygons([solid(rectangle(window.minX - 2 * frame.ringWidthMm, seam, window.maxX + 2 * frame.ringWidthMm, window.maxY + 2 * frame.ringWidthMm))], offsetPolygons(banner, -0.6));

  const regions: DesignRegion[] = [
    { id: "panel", name: "Caption band", layer: "frame", attach: "frame", material: "rim", polygons: panel },
    // The hole: one piece of bare wood in the window, glued to the back.
    { id: "hole", name: "Fairway", layer: "frame", attach: "glue", material: "frame", polygons: ground },
    // Not pieces: areas of that piece to colour by hand, each scored round so the ink stays in. Small glued
    // parts were hard to handle, and a marker is how these get their colour anyway.
    { id: "carry", name: "Rough", layer: "frame", attach: "paint", material: "rough", polygons: carry },
    { id: "water", name: "Water", layer: "frame", attach: "paint", material: "water", polygons: water },
    { id: "bunker", name: "Bunker", layer: "frame", attach: "paint", material: "sand", polygons: bunkers },
    { id: "tee", name: "Tee", layer: "frame", attach: "paint", material: "tee", polygons: tees },
    { id: "green", name: "Green", layer: "frame", attach: "paint", material: "green", polygons: greens },
    // Last, so nothing takes a bite of it; and free of the body's edge, which it is made to cross.
    { id: "plaque", name: "Banner", layer: "accent", attach: "glue", overhang: true, material: "lettering", polygons: banner },
  ];

  const closed = (polygons: Polygon[]) => polygons.flatMap((polygon) => [polygon.outer, ...polygon.holes]);
  const engravings: DesignEngraving[] = greens.map((green, index) => ({ id: `flag-${index + 1}`, layer: "frame", kind: "line", paths: flag(ringCentroid(green.outer)) }));
  // The plaque's face: engraved everywhere but the letters. The outline and the letters together, by the
  // even-odd rule, are exactly that, and a letter's counter comes out engraved as it should.
  engravings.push({ id: "plaque-ground", layer: "accent", kind: "fill", paths: closed([...banner, ...letters]) });
  // And a scored line round each letter, which burns the ragged edge of the engraving clean.
  engravings.push({ id: "plaque-edge", layer: "accent", kind: "line", paths: closed(letters).map((ring) => [...ring, ring[0]!]) });
  // The mown rough, where the map has it: one outline round the hole, scored on the back plate. It always
  // takes in the hole itself with a margin, since a map's rough may stop short of a tee or leave a green out.
  // The line is drawn only where the back plate shows, and simply stops where the rough runs out of the window.
  // The rough is widened by as much as the fairway is, so the band between their edges keeps its true width:
  // at its own scale it would all but vanish under a fairway drawn larger than life.
  const shown = clipPolygons(offsetPolygons(view, -MOWN_EDGE_MM), unionPolygons(offsetPolygons(ground, MOWN_CLEAR_MM), offsetPolygons(banner, MOWN_CLEAR_MM)), "difference");
  const mown = fitted.rough.length && ground.length ? cuttable(unionPolygons(offsetPolygons(fitted.rough, FAIRWAY_GROW * height), offsetPolygons(ground, MOWN_MARGIN_MM))).map((polygon) => solid(polygon.outer)) : [];
  if (mown.length) {
    const edge = clipLines(mown.map((polygon) => [...polygon.outer, polygon.outer[0]!]), shown);
    if (edge.length) engravings.push({ id: "rough", layer: "back", kind: "line", paths: edge });
  }
  // The cart paths, where the map has them: scored on the back plate in dashes, as a map draws a path, so
  // they are not taken for the edge of the rough they wander across.
  const cartPaths = ground.length ? clipLines(fitted.paths, shown) : [];
  if (cartPaths.length) engravings.push({ id: "paths", layer: "back", kind: "line", paths: cartPaths.flatMap((path) => dashed(path, PATH_DASH_MM, PATH_GAP_MM)) });
  // Trees fill the rough the ring leaves round the hole: clear of everything glued on it and of the ring's edge,
  // outside the mown rough, which is open ground, and off the paths. Where the map has the course's woods
  // the trees stand in them and nowhere else: a hole on open prairie is left open.
  if (options.trees && ground.length) {
    const occupied = unionPolygons(offsetPolygons(ground, 2.4), offsetPolygons(banner, 2.4), offsetPolygons(mown, MOWN_TREES_MM), strokeLines(cartPaths, PATH_TREES_MM));
    const drawn = trees(hole, occupied, polygonBounds(view), offsetPolygons(view, -2.6), fitted.woods ? { woods: fitted.woods, planted: fitted.trees } : undefined);
    if (drawn.length) engravings.push({ id: "trees", layer: "back", kind: "line", paths: drawn });
  }
  if (mark.length) {
    engravings.push({ id: "mark-back", layer: "back", kind: "fill", paths: closed(mark) });
    engravings.push({ id: "mark-frame", layer: "frame", kind: "fill", paths: closed(mark) });
  }
  // The line along the rim is artwork by the time it leaves here, letter by letter; the planner cannot set type on a curve.
  if (rimText.length) engravings.push({ id: "details", layer: "frame", kind: "fill", paths: rimText });
  const texts: DesignText[] = lines.map((line) => ({ id: line.id, layer: "frame", role: line.role, text: line.text, at: { x: centreX, y: line.y, sizeMm: line.sizeMm } }));
  return {
    regions: regions.filter((region) => region.polygons.length),
    engravings,
    texts,
    // The back plate is seen as rough, the frame plate as the red rim. The palette's "frame" is its fairway colour, worn by the fairway piece.
    plates: { back: "rough", frame: "rim" },
  };
}
