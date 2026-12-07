import type { BoxPlan } from "../box/box.ts";
import type { ItemRef } from "../module/contract.ts";
import type { ProjectConfigV1 } from "../project/config.ts";
import { assemblyGuide, type GuideOptions } from "./guide.ts";
import { ornamentSvg } from "./ornament-svg.ts";
import type { NestPlan } from "./sheet-nest/engine.ts";
import { materialSheets, type SetEntry, type Sheet, type SheetEntry, type SheetOptions } from "./sheets.ts";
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
  /** A box for the set. Its panels get files of their own, and join the set's sheets. */
  box?: BoxPlan;
  /** What a nesting search found for the set's sheets (see `sheetJobs`). A plan that is not for these pieces is ignored. */
  nestPlans?: readonly NestPlan[];
  /**
   * How to write the illustrated guide: its language, its sentences and the colours of its pictures.
   * Without it there is no guide, only the README: core has no words of its own in any language but that file's.
   */
  guide?: GuideOptions;
}

/** How the box is named among a set's ornaments: in file names and in the ids inside them. */
export const BOX_ITEM: ItemRef = { id: "box", label: "Box" };

/** The box as one more thing to cut: its panels are large, so each is packed on its own. */
export function boxEntry(box: BoxPlan): SheetEntry {
  return { item: BOX_ITEM, plan: box, separate: true };
}

const millimetres = (value: number) => String(Math.round(value * 10) / 10);

function boxReadme(box: BoxPlan, boxSheets: readonly Sheet[]): string[] {
  const { layout } = box;
  return [
    "The box",
    `  box/        A box for the set, cut from the same stock: ${millimetres(layout.lid.widthMm)} x ${millimetres(layout.lid.depthMm)} x ${millimetres(layout.heightMm)} mm closed.`,
    `              The ornaments lie flat in ${layout.stacks} stack(s) of up to ${layout.perStack}. Its panels are on the sheets above as`,
    "              well, with the ornaments; these files hold the box alone.",
    ...boxSheets.map((sheet) => `  box/${sheet.fileName}  ${sheet.pieceCount} piece(s)${sheet.oversized ? "  LARGER THAN YOUR STOCK: a panel does not fit the sheet size given" : ""}`),
    "",
    "Assembling the box",
    "  1. Press the four walls onto the base, fingers into fingers, with glue in the joints. The two",
    "     long walls are alike, and so are the two short ones. A divider goes in with the long walls:",
    "     its tabs sit in their slots and in the slot in the base.",
    "  2. Glue the lid's rim onto the lid, engraved sides up, edges flush.",
    "  3. Lay the lid's lip in the top of the box, put glue on it, and set the lid on it, centred.",
    "     Lift the lid off before the glue grips the walls.",
    ...(box.lid.some((piece) => piece.paints.length) ? ["  The scored outlines on the lid are areas to colour by hand, as on the ornaments."] : []),
    "",
  ];
}

function readme(entries: readonly SetEntry[], sheets: readonly Sheet[], boxSheets: readonly Sheet[], options: PackageOptions): string {
  const loose = entries.reduce((sum, entry) => sum + entry.plan.pieces.filter((piece) => piece.kind === "loose").length, 0);
  return [
    options.title,
    "=".repeat(options.title.length),
    "",
    `${entries.length} ornament(s), cut in layers. All files are millimetres at full size.`,
    ...(options.guide ? ["GUIDE.html has the same in pictures: what to cut, what to colour, and how an ornament goes together.", "Open it in any browser."] : []),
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
    "              small pieces is the number of the ornament they belong to. An ornament's pieces",
    "              are upright or turned half a turn, never a quarter, so the grain runs the same",
    "              way on all of them. Stain or dye a sheet whole before cutting it.",
    ...(sheets.some((sheet) => sheet.method === "sparrow") ? [
      "              Nested with sparrow (MIT, (c) 2025 Jeroen Gardeyn, KU Leuven) and jagua-rs (MPL-2.0):",
      "              https://github.com/JeroenGar/sparrow",
    ] : []),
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
    ...(options.box ? boxReadme(options.box, boxSheets) : []),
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
  const box = options.box ? [boxEntry(options.box)] : [];
  const sheets = materialSheets([...entries, ...box], drawing, options.nestPlans);
  // The box alone is a job of its own, which no search was run on: its files are packed by bounding boxes.
  const boxSheets = materialSheets(box, drawing);
  const digits = String(entries.length).length;
  // The running number in front keeps an ornament's file name unique even when ids read alike once made safe.
  return [
    { path: "README.txt", text: readme(entries, sheets, boxSheets, options) },
    ...(options.guide ? [{ path: "GUIDE.html", text: assemblyGuide({ title: options.title, entries, sheets, sheetWidthMm: options.sheetWidthMm, sheetHeightMm: options.sheetHeightMm, box: options.box, attribution: options.attribution }, options.guide) }] : []),
    ...(options.attribution ? [{ path: "ATTRIBUTION.txt", text: `${options.attribution}\n` }] : []),
    ...(options.project ? [{ path: "project.json", text: `${JSON.stringify(options.project, null, 2)}\n` }] : []),
    ...entries.map((entry, index) => ({ path: `ornaments/${String(index + 1).padStart(digits, "0")}-${safeName(entry.item.id)}.svg`, text: ornamentSvg(entry.plan, drawing) })),
    ...sheets.map((sheet) => ({ path: `sheets/${sheet.fileName}`, text: sheet.svg })),
    ...boxSheets.map((sheet) => ({ path: `box/${sheet.fileName}`, text: sheet.svg })),
  ];
}
