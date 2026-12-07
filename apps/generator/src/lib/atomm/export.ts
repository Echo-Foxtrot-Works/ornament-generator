import { BOX_ITEM, ornamentSvg, safeName, type BoxPlan, type SetEntry } from "@ornaments/core";
import type { ExportIntent } from "#lib/atomm/atomm-bridge.ts";
import { t } from "#lib/i18n/i18n.ts";
import type { StudioState } from "#lib/studio/studio.svelte.ts";

const MIME: Record<string, string> = { svg: "image/svg+xml", json: "application/json", txt: "text/plain" };

/** The name of the file Open in Studio sends: the selected ornament with all of its pieces, or the box with all of its panels. */
export function studioFilename(studio: StudioState): string {
  return `${safeName(studio.title)}-${safeName(studio.boxShown ? BOX_ITEM.id : (studio.selected?.id ?? "ornament"))}.svg`;
}

/** The box as one file, its panels in rows no wider than the stock. */
export function boxSvg(studio: StudioState, box: BoxPlan): string {
  return ornamentSvg(box, { kerfMm: studio.frame.kerfMm, credit: studio.attribution, wrapMm: studio.sheet.widthMm });
}

/** The files of a download, named flat: the platform takes a list of files, not folders. */
export function downloadFiles(studio: StudioState, entries?: readonly SetEntry[]): { filename: string; text: string }[] {
  return studio.package(entries).map((file) => ({ filename: file.path.replaceAll("/", "-"), text: file.text }));
}

/**
 * What the platform's Export button receives.
 * - Open in Studio: one SVG, the selected ornament, or the box when that is
 *   what the canvas shows. Studio is one job on one machine bed; a whole set
 *   on one canvas would be metres wide.
 * - Download: the full set, as the standalone ZIP holds it.
 */
export function atommExport(studio: StudioState, intent: ExportIntent, box?: BoxPlan): AtommExportFile | AtommExportFile[] {
  const plan = studio.current;
  // Refuse rather than export the course that was on screen before: see `StudioState.settled`.
  if (!plan || !studio.settled) throw new Error(t("export.nothing"));
  if (intent === "openInStudio" && studio.boxShown) {
    // The box is planned from the whole set, which may still be on its way.
    if (!box) throw new Error(t("export.nothing"));
    return { filename: studioFilename(studio), blob: new Blob([boxSvg(studio, box)], { type: MIME.svg }) };
  }
  if (intent === "openInStudio") return { filename: studioFilename(studio), blob: new Blob([ornamentSvg(plan, { kerfMm: studio.frame.kerfMm, credit: studio.attribution })], { type: MIME.svg }) };
  return downloadFiles(studio).map((file) => ({ filename: file.filename, blob: new Blob([file.text], { type: MIME[file.filename.split(".").pop() ?? ""] ?? "text/plain" }) }));
}
