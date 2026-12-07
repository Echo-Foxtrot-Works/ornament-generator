import type { ItemRef } from "../module/contract.ts";
import type { OrnamentPlan, PlanPiece } from "../ornament/stack.ts";
import { cutBounds, pieceGroup } from "./ornament-svg.ts";
import { creditElement, ENGRAVE_LINE, formatNumber, safeName, uniqueNames } from "./svg-primitives.ts";

/** Something to lay out on sheets: an ornament of the set, or the set's box. */
export interface SheetEntry {
  item: ItemRef;
  plan: Pick<OrnamentPlan, "pieces">;
  /**
   * Pack each piece on its own instead of keeping those of one material in a
   * row: for a box, whose panels side by side would be wider than any sheet.
   */
  separate?: boolean;
}

/** One ornament of a set, planned. */
export interface SetEntry extends SheetEntry {
  plan: OrnamentPlan;
}

export interface SheetOptions {
  kerfMm: number;
  /** The stock the set is cut from. */
  sheetWidthMm: number;
  sheetHeightMm: number;
  /** Clear border around each sheet. */
  marginMm?: number;
  /** Space between pieces. */
  gapMm?: number;
  /** A credit the data's licence requires, written into every sheet as its description. */
  credit?: string;
}

export interface Sheet {
  /** Every piece on a sheet shares a material, so each sheet is one colour of stock. */
  material: string;
  /** 1-based, within the material. */
  index: number;
  /**
   * What to call the file, e.g. "light-green-2.svg": unique within the set,
   * which the material's name alone is not once it is made safe for a file
   * system ("Light Green" and "light-green" are two materials and one name).
   */
  fileName: string;
  widthMm: number;
  heightMm: number;
  /** True when a piece is bigger than the stock, so the sheet was enlarged to hold it. */
  oversized: boolean;
  pieceCount: number;
  svg: string;
}

const LABEL_HEIGHT_MM = 4;
const STROKE_MM = 0.1;

// Seven-segment digits, in a box 0.5 wide and 1 tall: no font needed to mark which ornament a cluster belongs to.
const SEGMENTS: Record<string, readonly [number, number, number, number]> = {
  a: [0, 0, 0.5, 0], b: [0.5, 0, 0.5, 0.5], c: [0.5, 0.5, 0.5, 1], d: [0, 1, 0.5, 1], e: [0, 0.5, 0, 1], f: [0, 0, 0, 0.5], g: [0, 0.5, 0.5, 0.5],
};
const DIGITS = ["abcdef", "bc", "abged", "abgcd", "fgbc", "afgcd", "afgedc", "abc", "abcdefg", "abfgcd"];

/** A number scored in seven-segment digits, its top-left corner at (x, y). Returns the paths and the width used. */
function scoredNumber(value: number, x: number, y: number, height: number): { svg: string; width: number } {
  const advance = height * 0.8;
  const digits = [...String(value)];
  const svg = digits.map((digit, position) => [...(DIGITS[Number(digit)] ?? "")].map((segment) => {
    const [x1, y1, x2, y2] = SEGMENTS[segment]!;
    const left = x + position * advance;
    return `<path d="M${formatNumber(left + x1 * height)} ${formatNumber(y + y1 * height)} L${formatNumber(left + x2 * height)} ${formatNumber(y + y2 * height)}" ${ENGRAVE_LINE} stroke-width="${STROKE_MM}"/>`;
  }).join("")).join("");
  return { svg, width: digits.length * advance - height * 0.3 };
}

/** The pieces of one ornament that share a material, laid in a row: the unit that is packed onto a sheet. */
interface Cluster {
  width: number;
  height: number;
  pieceCount: number;
  /** `names` hands out the ids of the sheet the cluster lands on. */
  render(x: number, y: number, names: (name: string) => string): string;
}

/** `owner` is the ornament's name in ids: its item id made safe, and unique within the set. */
function cluster(owner: string, number: number, pieces: PlanPiece[], options: Required<Omit<SheetOptions, "credit">>): Cluster {
  // Loose pieces of different ornaments look alike once cut, so each cluster of them carries its ornament's number.
  const labelled = pieces.some((piece) => piece.kind === "loose");
  const labelWidth = labelled ? scoredNumber(number, 0, 0, LABEL_HEIGHT_MM).width + options.gapMm : 0;
  const boxes = pieces.map((piece) => cutBounds(piece, options.kerfMm));
  const height = Math.max(labelled ? LABEL_HEIGHT_MM : 0, ...boxes.map((box) => box.maxY - box.minY));
  const width = labelWidth + boxes.reduce((sum, box) => sum + box.maxX - box.minX, 0) + options.gapMm * (pieces.length - 1);
  return {
    width,
    height,
    pieceCount: pieces.length,
    render: (x, y, names) => {
      // Asked for first, as it is written first: ids are handed out in the order of the file.
      const label = labelled ? `<g id="${names(`${owner}-${safeName(pieces[0]!.material, "material")}-label`)}">${scoredNumber(number, x, y, LABEL_HEIGHT_MM).svg}</g>` : "";
      let cursor = x + labelWidth;
      const groups = pieces.map((piece, index) => {
        const box = boxes[index]!;
        const group = pieceGroup(piece, options.kerfMm, cursor - box.minX, y - box.minY, `${owner}-`, names);
        cursor += box.maxX - box.minX + options.gapMm;
        return group;
      });
      return label + groups.join("");
    },
  };
}

/**
 * Every piece of a set, sorted onto sheets by material, so each colour of
 * stock is cut once for the whole set. Packing is by rows, tallest first:
 * simple, and close to tight for pieces that are mostly round.
 *
 * On a sheet, as in `ornamentSvg`, engraving comes before cutting within each
 * piece rather than across the file: a piece stays one root group, and cutting
 * one piece free does not move its neighbours.
 */
export function materialSheets(entries: readonly SheetEntry[], sheetOptions: SheetOptions): Sheet[] {
  const options = { marginMm: 3, gapMm: 2, ...sheetOptions };
  const innerWidth = options.sheetWidthMm - 2 * options.marginMm;
  const innerHeight = options.sheetHeightMm - 2 * options.marginMm;
  // Names are made unique once for the set, in its own order, so a piece is called the same on every sheet
  // and two ornaments whose ids read alike once made safe (or not at all: "ornament") stay apart.
  const ownerNames = uniqueNames();
  const owners = entries.map((entry) => ownerNames(safeName(entry.item.id)));
  const fileNames = uniqueNames();
  const materials = [...new Set(entries.flatMap((entry) => entry.plan.pieces.filter((piece) => piece.polygons.length).map((piece) => piece.material)))];

  return materials.flatMap((material) => {
    const fileStem = fileNames(safeName(material, "material"));
    const clusters = entries
      .map((entry, index) => ({ owner: owners[index]!, number: index + 1, separate: entry.separate === true, pieces: entry.plan.pieces.filter((piece) => piece.material === material && piece.polygons.length) }))
      .flatMap((group) => (group.separate ? group.pieces.map((piece) => ({ ...group, pieces: [piece] })) : [group]))
      .filter((group) => group.pieces.length)
      .map((group) => cluster(group.owner, group.number, group.pieces, options))
      .sort((left, right) => right.height - left.height);

    const sheets: { content: string[]; names: (name: string) => string; pieceCount: number; width: number; height: number; oversized: boolean }[] = [];
    let x = 0;
    let y = 0;
    let rowHeight = 0;
    const newSheet = () => {
      sheets.push({ content: [], names: uniqueNames(), pieceCount: 0, width: options.sheetWidthMm, height: options.sheetHeightMm, oversized: false });
      x = 0;
      y = 0;
      rowHeight = 0;
    };
    for (const unit of clusters) {
      if (!sheets.length) newSheet();
      if (x > 0 && x + unit.width > innerWidth) {
        x = 0;
        y += rowHeight + options.gapMm;
        rowHeight = 0;
      }
      if ((x > 0 || y > 0) && y + unit.height > innerHeight) newSheet();
      const sheet = sheets.at(-1)!;
      // Only a piece alone at the start of a sheet can still not fit: the stock is too small for it.
      if (unit.width > innerWidth || unit.height > innerHeight) {
        sheet.oversized = true;
        sheet.width = Math.max(sheet.width, unit.width + 2 * options.marginMm);
        sheet.height = Math.max(sheet.height, y + unit.height + 2 * options.marginMm);
      }
      sheet.content.push(unit.render(options.marginMm + x, options.marginMm + y, sheet.names));
      sheet.pieceCount += unit.pieceCount;
      x += unit.width + options.gapMm;
      rowHeight = Math.max(rowHeight, unit.height);
    }

    return sheets.map((sheet, index): Sheet => ({
      material,
      index: index + 1,
      // The sheet number comes last, so two stems can never spell one file between them.
      fileName: `${fileStem}-${index + 1}.svg`,
      widthMm: sheet.width,
      heightMm: sheet.height,
      oversized: sheet.oversized,
      pieceCount: sheet.pieceCount,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${formatNumber(sheet.width)}mm" height="${formatNumber(sheet.height)}mm" viewBox="0 0 ${formatNumber(sheet.width)} ${formatNumber(sheet.height)}">${creditElement(sheetOptions.credit)}${sheet.content.join("")}</svg>`,
    }));
  });
}
