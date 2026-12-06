import type { Point2D } from "../types.ts";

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

export function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** A file or SVG id segment: lower-case words joined by hyphens. Accented letters keep their base letter. */
export function safeName(name: string, fallback = "ornament"): string {
  const plain = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const value = plain.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return value || fallback;
}
