import type { PackageFile } from "@ornaments/core";
import { strToU8, zipSync } from "fflate";

/** Hands the browser a file to save. */
export function download(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export const svgBlob = (svg: string) => new Blob([svg], { type: "image/svg+xml" });

export function zipBlob(files: readonly PackageFile[]): Blob {
  const archive = zipSync(Object.fromEntries(files.map((file) => [file.path, strToU8(file.text)])));
  return new Blob([archive.slice()], { type: "application/zip" });
}
