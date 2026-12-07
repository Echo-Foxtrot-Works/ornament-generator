import { BOX_ITEM, ornamentSvg, safeName, type BoxPlan, type NestPlan, type SetEntry, type Sheet } from "@ornaments/core";
import type { ExportIntent } from "#lib/atomm/atomm-bridge.ts";
import { t } from "#lib/i18n/i18n.ts";
import { zipBlob } from "#lib/studio/download.ts";
import { safeFileName, type StudioState } from "#lib/studio/studio.svelte.ts";

const MIME = { svg: "image/svg+xml" };

/**
 * The name of the file Open in Studio sends: the selected ornament with all of
 * its pieces, the box with all of its panels, or, when one is picked in the
 * Export view, a sheet of the set: every piece of one material.
 */
export function studioFilename(studio: StudioState, sheet?: Sheet): string {
  if (sheet) return `${safeName(studio.title)}-${sheet.fileName}`;
  return `${safeName(studio.title)}-${safeName(studio.boxShown ? BOX_ITEM.id : (studio.selected?.id ?? "ornament"))}.svg`;
}

/** The box as one file, its panels in rows no wider than the stock. */
export function boxSvg(studio: StudioState, box: BoxPlan): string {
  return ornamentSvg(box, { kerfMm: studio.frame.kerfMm, credit: studio.attribution, wrapMm: studio.sheet.widthMm });
}

/** The files of a download, as the Export view lists them: by the path each has inside the ZIP. */
export function downloadFiles(studio: StudioState, entries?: readonly SetEntry[], nestPlans?: readonly NestPlan[]): { filename: string; text: string }[] {
  return studio.package(entries, nestPlans).map((file) => ({ filename: file.path, text: file.text }));
}

/** The name of the full set's ZIP, here and on the platform. */
export function setFilename(studio: StudioState): string {
  return `${safeFileName(studio.title)}-set.zip`;
}

export interface ExportContext {
  /** The box, planned from the whole set, which may still be on its way. */
  box?: BoxPlan | undefined;
  /** The sheet picked in the Export view, when that is what the canvas shows. */
  sheet?: Sheet | undefined;
  /** What the nesting search found, for the sheets of a download. */
  nestPlans?: readonly NestPlan[] | undefined;
  /** Told how many files a download's ZIP holds. */
  zipped?: (files: number) => void;
}

/**
 * What the platform's Export button receives.
 * - Open in Studio: one SVG, whatever the canvas shows: the selected ornament,
 *   the box, or a sheet of one material picked in the Export view. Studio is
 *   one job on one machine bed; a whole set on one canvas would be metres wide.
 * - Download: the full set as one ZIP, the same one the standalone studio saves.
 *   Handed over as a list, the platform zips the files itself: flat, so the
 *   README's folders are not there, and named after the first file ("README.zip").
 */
export function atommExport(studio: StudioState, intent: ExportIntent, context: ExportContext = {}): AtommExportFile | AtommExportFile[] {
  const plan = studio.current;
  // Refuse rather than export the course that was on screen before: see `StudioState.settled`.
  if (!plan || !studio.settled) throw new Error(t("export.nothing"));
  if (intent === "openInStudio" && context.sheet) return { filename: studioFilename(studio, context.sheet), blob: new Blob([context.sheet.svg], { type: MIME.svg }) };
  if (intent === "openInStudio" && studio.boxShown) {
    if (!context.box) throw new Error(t("export.nothing"));
    return { filename: studioFilename(studio), blob: new Blob([boxSvg(studio, context.box)], { type: MIME.svg }) };
  }
  if (intent === "openInStudio") return { filename: studioFilename(studio), blob: new Blob([ornamentSvg(plan, { kerfMm: studio.frame.kerfMm, credit: studio.attribution })], { type: MIME.svg }) };
  const files = studio.package(undefined, context.nestPlans);
  // The platform sees one file; the person is told how many are inside it.
  context.zipped?.(files.length);
  return { filename: setFilename(studio), blob: zipBlob(files) };
}
