import { nonZeroPolygons } from "../geometry/clip.ts";
import type { Point2D, Polygon } from "../types.ts";
import glyphData from "./lora/lora.json";

/** One typeface, baked to paths (see lora/README.md). Font units, y up, baseline at 0. */
interface FontGlyphs {
  unitsPerEm: number;
  /** Character to [advance, path of absolute M/L/Q/C/Z commands with integer coordinates]. */
  glyphs: Record<string, [number, string]>;
  /** Two-character pair to an advance adjustment. */
  kerning: Record<string, number>;
}

const FONT = glyphData as unknown as FontGlyphs;
/**
 * Straight pieces per curve. Captions are a few millimetres tall, so each
 * piece is a few hundredths of a millimetre, well under a laser's spot; more
 * would only make the files larger.
 */
const CURVE_STEPS = 4;

// A glyph's rings in font units, flattened once and reused at every size.
const flattened = new Map<string, Point2D[][]>();

function glyphRings(character: string): Point2D[][] {
  const cached = flattened.get(character);
  if (cached) return cached;
  const rings: Point2D[][] = [];
  let ring: Point2D[] = [];
  let from: Point2D = { x: 0, y: 0 };
  for (const [, type, values] of (FONT.glyphs[character]?.[1] ?? "").matchAll(/([MLQCZ])([-\d ]*)/g)) {
    const n = values ? values.trim().split(" ").map(Number) : [];
    const p = (index: number): Point2D => ({ x: n[index] ?? 0, y: n[index + 1] ?? 0 });
    if (type === "M") {
      if (ring.length) rings.push(ring);
      ring = [p(0)];
    } else if (type === "L") {
      ring.push(p(0));
    } else if (type === "Q") {
      const [control, to] = [p(0), p(2)];
      for (let step = 1; step <= CURVE_STEPS; step += 1) {
        const t = step / CURVE_STEPS;
        const u = 1 - t;
        ring.push({ x: u * u * from.x + 2 * u * t * control.x + t * t * to.x, y: u * u * from.y + 2 * u * t * control.y + t * t * to.y });
      }
    } else if (type === "C") {
      const [first, second, to] = [p(0), p(2), p(4)];
      for (let step = 1; step <= CURVE_STEPS; step += 1) {
        const t = step / CURVE_STEPS;
        const u = 1 - t;
        ring.push({
          x: u ** 3 * from.x + 3 * u * u * t * first.x + 3 * u * t * t * second.x + t ** 3 * to.x,
          y: u ** 3 * from.y + 3 * u * u * t * first.y + 3 * u * t * t * second.y + t ** 3 * to.y,
        });
      }
    } else {
      if (ring.length) rings.push(ring);
      ring = [];
    }
    from = ring.at(-1) ?? from;
  }
  if (ring.length) rings.push(ring);
  flattened.set(character, rings);
  return rings;
}

/** Each character's position along the line, in font units, with the line's full advance. */
function layout(text: string): { placed: { character: string; x: number }[]; advance: number; missing: string[] } {
  const placed: { character: string; x: number }[] = [];
  const missing = new Set<string>();
  let x = 0;
  let previous = "";
  for (const character of text) {
    const glyph = FONT.glyphs[character];
    if (!glyph) {
      // Leave a gap the width of a space, so the rest of the line keeps its rhythm.
      missing.add(character);
      x += FONT.glyphs[" "]?.[0] ?? 0;
      previous = "";
      continue;
    }
    x += FONT.kerning[previous + character] ?? 0;
    placed.push({ character, x });
    x += glyph[0];
    previous = character;
  }
  return { placed, advance: x, missing: [...missing] };
}

/** Characters the typeface cannot draw. They are left out of the outline. */
export function missingCharacters(text: string): string[] {
  return layout(text).missing;
}

/** The width of a line of text set at `sizeMm` (the font's em), in millimetres. */
export function textWidth(text: string, sizeMm: number): number {
  return (layout(text).advance * sizeMm) / FONT.unitsPerEm;
}

/**
 * A line of text as filled shapes in ornament space: centred on `x`, its
 * baseline at `y`, set at `sizeMm`. A file that carries these needs no font
 * on the machine that opens it.
 */
export function outlineText(text: string, sizeMm: number, x: number, y: number): Polygon[] {
  const line = layout(text);
  const scale = sizeMm / FONT.unitsPerEm;
  const left = x - (line.advance * scale) / 2;
  // Font units have y up; ornament space has y down.
  const rings = line.placed.flatMap((glyph) => glyphRings(glyph.character).map((ring) => ring.map((point) => ({ x: left + (glyph.x + point.x) * scale, y: y - point.y * scale }))));
  // One fill across the whole line: letters that touch become one shape instead of overlapping twice.
  return nonZeroPolygons(rings);
}
