import type { ProjectConfigV1 } from "../project/config.ts";
import { ornamentSvg } from "./ornament-svg.ts";
import { materialSheets, type SetEntry, type Sheet, type SheetOptions } from "./sheets.ts";
import { safeName } from "./svg-primitives.ts";

export interface PackageFile {
  /** Path inside the package, with forward slashes. */
  path: string;
  text: string;
}

export interface PackageOptions extends SheetOptions {
  title: string;
  /** A credit the data's licence requires; shipped as ATTRIBUTION.txt. */
  attribution?: string;
  /** Saved alongside, so the set can be regenerated. */
  project?: ProjectConfigV1;
}

function readme(entries: readonly SetEntry[], sheets: readonly Sheet[], options: PackageOptions): string {
  const loose = entries.reduce((sum, entry) => sum + entry.plan.pieces.filter((piece) => piece.kind === "loose").length, 0);
  return [
    options.title,
    "=".repeat(options.title.length),
    "",
    `${entries.length} ornament(s), cut in layers. All files are millimetres at full size.`,
    "",
    "Colours",
    "  Red line   (#FE0002)  cut",
    "  Blue line  (#2366FF)  score: artwork lines, and outlines showing where a glued piece goes",
    "  Blue fill  (#2366FF)  engrave: the captions",
    "",
    "Two ways to cut the same set",
    "  ornaments/  One file per ornament with all of its pieces. Use these to cut one",
    "              ornament from a single material and colour it afterwards.",
    "  sheets/     The whole set sorted by material, one colour of stock per file.",
    `              Sized for ${options.sheetWidthMm} x ${options.sheetHeightMm} mm stock. A scored number beside a group of`,
    "              small pieces is the number of the ornament they belong to.",
    "",
    "Sheets",
    ...sheets.map((sheet) => `  sheets/${sheet.fileName}  ${sheet.pieceCount} piece(s)${sheet.oversized ? "  LARGER THAN YOUR STOCK: a piece does not fit the sheet size given" : ""}`),
    "",
    "Assembly, for each ornament",
    "  1. Back plate at the bottom, scored side up.",
    "  2. Glue the frame on top, lining up the outline and the hanger hole.",
    "  3. Glue inlays onto the back plate inside their scored outlines.",
    "  4. Glue accents on top, inside the outlines scored on the frame layer.",
    "  5. If the ornament has a top plate and a rim, glue them on in that order, lining up the outline and the hanger hole.",
    "  6. Glue any lettering onto the rim, inside its scored outlines.",
    `  ${loose} small piece(s) are glued on in total.`,
    "",
    "A scored outline inside a piece, with nothing to glue there, marks an area to colour by hand",
    "after cutting: the line keeps the ink from running.",
    "",
    "Captions are drawn as outlines, so no font is needed to open these files.",
    "",
  ].join("\n");
}

/**
 * Everything a maker needs for a set, as text files. Zipping them is the
 * app's job, so core stays free of an archive library.
 */
export function exportPackage(entries: readonly SetEntry[], options: PackageOptions): PackageFile[] {
  // Every SVG carries the credit itself: files are passed on one at a time, without ATTRIBUTION.txt.
  const drawing = { ...options, credit: options.attribution };
  const sheets = materialSheets(entries, drawing);
  const digits = String(entries.length).length;
  // The running number in front keeps an ornament's file name unique even when ids read alike once made safe.
  return [
    { path: "README.txt", text: readme(entries, sheets, options) },
    ...(options.attribution ? [{ path: "ATTRIBUTION.txt", text: `${options.attribution}\n` }] : []),
    ...(options.project ? [{ path: "project.json", text: `${JSON.stringify(options.project, null, 2)}\n` }] : []),
    ...entries.map((entry, index) => ({ path: `ornaments/${String(index + 1).padStart(digits, "0")}-${safeName(entry.item.id)}.svg`, text: ornamentSvg(entry.plan, drawing) })),
    ...sheets.map((sheet) => ({ path: `sheets/${sheet.fileName}`, text: sheet.svg })),
  ];
}
