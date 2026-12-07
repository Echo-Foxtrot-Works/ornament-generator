import type { Point2D } from "../types.ts";
import { outlineSteps } from "./arcs.ts";

// Atomm's processing colours (https://dev.atomm.com/docs/export/svg-color-spec).
// The platform sorts shapes into processes by these exact values: a red stroke
// is a cut, a blue stroke a line engraving (score), a blue fill a fill
// engraving. Any other colour, black included, lands in "Other vector" with no
// process assigned.
export const CUT = "#FE0002";
export const SCORE = "#2366FF";
export const ENGRAVE = "#2366FF";
export const ENGRAVE_FILL = "#2366FF";
// Keep processing intent on each leaf shape: importers may flatten SVG groups.
export const CUT_LINE = `fill="none" stroke="${CUT}"`;
export const ENGRAVE_LINE = `fill="none" stroke="${ENGRAVE}"`;

/** Millimetres to three decimals (a micron), without trailing zeros or a negative zero. */
export function formatNumber(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded === 0 ? 0 : rounded);
}

export function pathData(points: readonly Point2D[], closePath = false): string {
  const commands = points.map((point, index) => `${index === 0 ? "M" : "L"}${formatNumber(point.x)} ${formatNumber(point.y)}`);
  if (closePath) commands.push("Z");
  return commands.join(" ");
}

/**
 * A path the machine follows, a cut or a score, with its arcs written as arcs:
 * a circle is then two sweeps, not 96 short lines the head stops at. What is
 * not on a circle stays the lines it was.
 */
export function curvedPathData(points: readonly Point2D[], closePath = false): string {
  const { start, steps } = outlineSteps(points, closePath);
  const point = (value: Point2D) => `${formatNumber(value.x)} ${formatNumber(value.y)}`;
  const commands = [`M${point(start)}`];
  // A closed path's last line is the one "Z" draws.
  const drawn = closePath && steps.at(-1)?.kind === "line" ? steps.slice(0, -1) : steps;
  for (const step of drawn) commands.push(step.kind === "line" ? `L${point(step.to)}` : `A${formatNumber(step.radius)} ${formatNumber(step.radius)} 0 0 ${step.clockwise ? 1 : 0} ${point(step.to)}`);
  if (closePath) commands.push("Z");
  return commands.join(" ");
}

/** Whether XML 1.0 allows a character at all. One it does not allow cannot be written even as `&#1;`. */
function xmlCharacter(code: number): boolean {
  return code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000;
}

/**
 * Text for an attribute or element. Besides escaping markup it drops what
 * XML forbids outright (control characters other than tab, line feed and
 * carriage return, half of a surrogate pair, U+FFFE and U+FFFF): a name pasted
 * with one of those in it would otherwise make the whole file unreadable.
 */
export function escapeXml(text: string): string {
  // Iterating a string goes by code point, so half a surrogate pair arrives alone, as a code in D800 to DFFF.
  const legal = [...text].filter((character) => xmlCharacter(character.codePointAt(0)!)).join("");
  return legal.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** A file or SVG id segment: lower-case words joined by hyphens. Accented letters keep their base letter. */
export function safeName(name: string, fallback = "ornament"): string {
  const plain = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const value = plain.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return value || fallback;
}

/**
 * Hands out names that are not yet taken, adding "-2", "-3" and so on to one
 * that is. `safeName` maps many names to one ("Light Green" and "light-green";
 * every name in a script it cannot spell), and two files of one name in a zip,
 * or two ids in one SVG, silently lose one. The result depends only on the
 * order of asking, so the same set always gets the same names.
 */
export function uniqueNames(): (name: string) => string {
  const taken = new Set<string>();
  return (name) => {
    let candidate = name;
    for (let count = 2; taken.has(candidate); count += 1) candidate = `${name}-${count}`;
    taken.add(candidate);
    return candidate;
  };
}

/**
 * A credit carried inside an SVG as its description: not drawn, not cut, and
 * read by any viewer that shows a file's details. A file made from licensed
 * data has to say so wherever it goes, and one ornament is often sent alone.
 */
export function creditElement(credit: string | undefined): string {
  return credit?.trim() ? `<desc>${escapeXml(credit.trim())}</desc>` : "";
}
