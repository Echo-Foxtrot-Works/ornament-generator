import { clipPolygons, offsetPolygons } from "../../geometry/clip.ts";
import { polygonArea, polygonBounds, solid, type Bounds } from "../../geometry/shapes.ts";
import type { Polygon } from "../../types.ts";
import type { NestPart, NestPlacement, NestSettings, NestSheet } from "./engine.ts";
import { rotatedBounds, transformPoints } from "./transform.ts";

/**
 * How far a placed outline may cross the usable sheet's edge, or fall short
 * of the spacing. The engine works in single precision and may cross the edge
 * by its 0.01 mm fit tolerance; both are far under a laser's kerf.
 */
export const PLACEMENT_TOLERANCE_MM = 0.02;

/** Whether a part fits the sheet inside its margin, alone, in one of its turns. */
export function fitsSheet(part: NestPart, settings: NestSettings): boolean {
  const width = settings.sheetWidthMm - 2 * settings.marginMm;
  const height = settings.sheetHeightMm - 2 * settings.marginMm;
  return part.orientationsDeg.some((rotationDeg) => {
    const bounds = rotatedBounds(part.outline, rotationDeg);
    return bounds.maxX - bounds.minX <= width + 1e-6 && bounds.maxY - bounds.minY <= height + 1e-6;
  });
}

/** Problems with one sheet: parts past the margin, turned a way they may not be, or closer together than the spacing. */
export function verifySheet(partsById: ReadonlyMap<string, NestPart>, placements: readonly NestPlacement[], settings: NestSettings): string[] {
  const problems: string[] = [];
  const placed: { label: string; polygon: Polygon; bounds: Bounds }[] = [];
  for (const placement of placements) {
    const part = partsById.get(placement.partId);
    if (!part) {
      problems.push(`Unknown part ${placement.partId}.`);
      continue;
    }
    const turned = ((placement.rotationDeg % 360) + 360) % 360;
    if (!part.orientationsDeg.some((allowed) => Math.abs((((allowed % 360) + 360) % 360) - turned) < 1e-6)) problems.push(`${part.label} is turned ${placement.rotationDeg}°, which it may not be.`);
    const polygon = solid(transformPoints(part.outline, { rotationDeg: placement.rotationDeg, x: placement.xMm, y: placement.yMm }));
    placed.push({ label: part.label, polygon, bounds: polygonBounds([polygon]) });
  }
  const low = settings.marginMm - PLACEMENT_TOLERANCE_MM;
  const highX = settings.sheetWidthMm - settings.marginMm + PLACEMENT_TOLERANCE_MM;
  const highY = settings.sheetHeightMm - settings.marginMm + PLACEMENT_TOLERANCE_MM;
  for (const { label, bounds } of placed) {
    if (bounds.minX < low || bounds.minY < low || bounds.maxX > highX || bounds.maxY > highY) problems.push(`${label} reaches past the sheet margin.`);
  }
  // Grow each outline by half the spacing, less the tolerance: two grown
  // outlines only overlap when the parts are closer than the spacing allows.
  // Round joins measure true distance; a miter overshoots a sharp corner.
  const grow = Math.max(0, settings.spacingMm / 2 - PLACEMENT_TOLERANCE_MM / 2);
  const grown = new Map<number, Polygon[]>();
  const grownOf = (index: number) => {
    if (!grown.has(index)) grown.set(index, grow > 0 ? offsetPolygons([placed[index]!.polygon], grow, "round") : [placed[index]!.polygon]);
    return grown.get(index)!;
  };
  for (let first = 0; first < placed.length; first += 1) {
    for (let second = first + 1; second < placed.length; second += 1) {
      const a = placed[first]!.bounds;
      const b = placed[second]!.bounds;
      const reach = settings.spacingMm;
      if (a.maxX + reach < b.minX || b.maxX + reach < a.minX || a.maxY + reach < b.minY || b.maxY + reach < a.minY) continue;
      if (polygonArea(clipPolygons(grownOf(first), grownOf(second), "intersection")) > 1e-3) problems.push(`${placed[first]!.label} and ${placed[second]!.label} are closer than the spacing.`);
    }
  }
  return problems;
}

/** Problems with a whole layout: every part placed exactly once, and every sheet valid. */
export function verifySheets(parts: readonly NestPart[], sheets: readonly NestSheet[], settings: NestSettings): string[] {
  const partsById = new Map(parts.map((part) => [part.id, part]));
  const counts = new Map<string, number>();
  for (const sheet of sheets) for (const placement of sheet.placements) counts.set(placement.partId, (counts.get(placement.partId) ?? 0) + 1);
  const problems = parts.flatMap((part) => {
    const count = counts.get(part.id) ?? 0;
    return count === 1 ? [] : [count === 0 ? `${part.label} is not on any sheet.` : `${part.label} is placed ${count} times.`];
  });
  sheets.forEach((sheet, index) => {
    for (const problem of verifySheet(partsById, sheet.placements, settings)) problems.push(`Sheet ${index + 1}: ${problem}`);
  });
  return problems;
}
