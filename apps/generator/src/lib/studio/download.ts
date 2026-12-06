import type { PackageFile } from "@ornaments/core";
import { strToU8, zipSync } from "fflate";

/** Long enough for the browser to have started reading the file; Safari and Firefox read it after the click returns. */
const RELEASE_AFTER_MS = 60_000;

/** Hands the browser a file to save. */
export function download(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.hidden = true;
  // Some browsers ignore a click on a link that is not in the document.
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), RELEASE_AFTER_MS);
}

export const svgBlob = (svg: string) => new Blob([svg], { type: "image/svg+xml" });

export function zipBlob(files: readonly PackageFile[]): Blob {
  const archive = zipSync(Object.fromEntries(files.map((file) => [file.path, strToU8(file.text)])));
  return new Blob([archive.slice()], { type: "application/zip" });
}
