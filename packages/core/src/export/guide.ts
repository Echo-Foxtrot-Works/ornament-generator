import type { BoxPlan } from "../box/box.ts";
import { polygonBounds } from "../geometry/shapes.ts";
import type { ItemRef } from "../module/contract.ts";
import type { MessageValues } from "../module/translate.ts";
import type { PlanPiece } from "../ornament/stack.ts";
import type { Point2D, Polygon } from "../types.ts";
import type { SetEntry, Sheet } from "./sheets.ts";
import { escapeXml } from "./svg-primitives.ts";

/**
 * The sentences of the guide. Core holds no copy of them in any language: the
 * caller, which knows the language in use, says each one. `{placeholders}` are
 * filled from the values passed with the key.
 */
export type GuideKey =
  | "heading"
  | "factOrnaments"
  | "factSize"
  | "factThickness"
  | "factSheet"
  | "printHint"
  | "cutHeading"
  | "cutIntro"
  | "cutFile"
  | "cutHolds"
  | "cutPieces"
  | "cutOversized"
  | "cutSingles"
  | "colourHeading"
  | "colourSheets"
  | "colourHand"
  | "assembleHeading"
  | "assembleIntro"
  | "stepSort"
  | "stepBase"
  | "stepPlate"
  | "stepLoose"
  | "stepColour"
  | "setHeading"
  | "setIntro"
  | "boxHeading"
  | "boxFacts"
  | "boxWalls"
  | "boxRim"
  | "boxLid";

/** The colours pieces are drawn in: those of the preview the maker chose. They are a picture of the finished thing, not part of any cut file. */
export interface GuideColours {
  /** Keyed by a piece's `material`. */
  materials: Readonly<Record<string, string>>;
  /** Engraving on the dark materials, and on everything else. */
  engraveOnDark: string;
  engrave: string;
  /** The materials engraving shows light on. */
  dark: readonly string[];
  fallback: string;
}

export interface GuideOptions {
  /** A BCP 47 tag for the page's `lang`. */
  lang: string;
  text: (key: GuideKey, values?: MessageValues) => string;
  colours: GuideColours;
  thicknessMm: number;
  /** What an ornament is called, in the page's language. */
  itemLabel: (item: ItemRef) => string;
  /** What a piece is called. `boxed` is true for a piece of the box. */
  pieceName: (piece: PlanPiece, boxed: boolean) => string;
  /** What an area coloured by hand is called, where it has a name. */
  paintName: (name: string) => string;
}

export interface GuideInput {
  title: string;
  entries: readonly SetEntry[];
  /** The set's sheets, as written to `sheets/`. */
  sheets: readonly Sheet[];
  sheetWidthMm: number;
  sheetHeightMm: number;
  box?: BoxPlan | undefined;
  attribution?: string | undefined;
}

const DEPTH: Record<string, number> = { back: 0, frame: 1, accent: 2, rim: 3, crown: 4 };
const PAD_MM = 3;
/** Pictures are looked at, not cut: a hundredth of a millimetre is plenty, and a third of the file. */
const number = (value: number) => String(Math.round(value * 100) / 100 || 0);
const ring = (points: readonly Point2D[], close: boolean) => `M${points.map((point) => `${number(point.x)} ${number(point.y)}`).join("L")}${close ? "Z" : ""}`;
const area = (polygons: readonly Polygon[]) => polygons.flatMap((polygon) => [polygon.outer, ...polygon.holes]).map((points) => ring(points, true)).join("");
const millimetres = (value: number) => String(Math.round(value * 10) / 10);

/** One piece as it looks finished: its material, what is coloured on it by hand, and what is engraved and scored. */
function pieceMarkup(piece: PlanPiece, colours: GuideColours): string {
  const ink = colours.dark.includes(piece.material) ? colours.engraveOnDark : colours.engrave;
  const colour = (material: string) => colours.materials[material] ?? colours.fallback;
  return [
    `<path d="${area(piece.polygons)}" fill="${colour(piece.material)}" fill-rule="evenodd" stroke="#0004" stroke-width="0.15"/>`,
    ...piece.paints.map((paint) => `<path d="${area(paint.polygons)}" fill="${colour(paint.material)}" fill-rule="evenodd"/>`),
    piece.fills.length ? `<path d="${area(piece.fills)}" fill="${ink}" fill-rule="evenodd" opacity="0.9"/>` : "",
    piece.scores.length ? `<path d="${piece.scores.map((line) => ring(line, false)).join("")}" fill="none" stroke="${ink}" stroke-width="0.3" stroke-linejoin="round" opacity="0.8"/>` : "",
  ].join("");
}

function viewBox(pieces: readonly PlanPiece[]): string {
  const bounds = polygonBounds(pieces.flatMap((piece) => piece.polygons));
  return `${number(bounds.minX - PAD_MM)} ${number(bounds.minY - PAD_MM)} ${number(bounds.maxX - bounds.minX + 2 * PAD_MM)} ${number(bounds.maxY - bounds.minY + 2 * PAD_MM)}`;
}

/** Lower layers first, so each piece lies on what it is glued to. */
const stacked = <T extends PlanPiece>(pieces: readonly T[]): T[] => [...pieces].sort((left, right) => (DEPTH[left.layer] ?? 0) - (DEPTH[right.layer] ?? 0));

const STYLES = `
*{box-sizing:border-box}
body{margin:0;padding:32px 24px 64px;background:#f4f1ea;color:#221c16;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif}
main{max-width:960px;margin:0 auto}
h1{font-size:28px;line-height:1.2;margin:0 0 4px}
h2{font-size:20px;margin:40px 0 8px;padding-top:16px;border-top:1px solid #d9d2c3}
p{margin:0 0 12px;max-width:70ch}
.sub{color:#6b6156;margin-bottom:20px}
.cover{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:24px;align-items:center}
.facts{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0 0 16px}
.facts dt{color:#6b6156}
.facts dd{margin:0;font-weight:600}
.pic{display:block;width:100%;height:auto}
.hero{max-height:320px}
table{border-collapse:collapse;width:100%;margin:0 0 12px}
th,td{text-align:start;padding:6px 10px;border-bottom:1px solid #e3ddd0;vertical-align:middle}
th{font-weight:600;color:#6b6156;font-size:13px}
th:first-child,td:first-child{width:32%}
td.count{font-variant-numeric:tabular-nums}
.keep{break-inside:avoid}
code{font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:nowrap}
td.files{line-height:1.9}
td.files code{margin-inline-end:10px}
.swatch{display:inline-block;width:16px;height:16px;border-radius:4px;border:1px solid #0003;vertical-align:-3px;margin-inline-end:8px}
.warn{color:#a3340f;font-weight:600}
.key{display:flex;flex-wrap:wrap;gap:8px 20px;margin:0 0 16px;padding:0;list-style:none}
.steps{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:16px;margin:0 0 12px;padding:0;list-style:none;counter-reset:step}
.steps li{counter-increment:step;background:#fff;border:1px solid #e3ddd0;border-radius:8px;padding:12px;break-inside:avoid}
.steps li::before{content:counter(step);display:inline-grid;place-items:center;width:24px;height:24px;border-radius:12px;background:#221c16;color:#fff;font-weight:600;font-size:13px;margin-bottom:8px}
.steps p{margin:8px 0 0;font-size:14px}
.steps .ghost{opacity:0.28}
.set{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:16px;margin:0;padding:0;list-style:none}
.set li{text-align:center;font-size:13px;break-inside:avoid}
ol.plain{margin:0 0 12px;padding-inline-start:22px;max-width:70ch}
ol.plain li{margin-bottom:6px}
.box{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:24px;align-items:start}
footer{margin-top:40px;color:#6b6156;font-size:13px}
.noprint{color:#6b6156;font-size:13px}
@media (max-width:640px){.cover,.box{grid-template-columns:minmax(0,1fr)}}
@media print{body{background:#fff;padding:0}.noprint{display:none}h2{break-after:avoid}.steps li{border-color:#bbb}}
`.trim().replace(/\n/g, "");

/**
 * The set as a page to print or keep open beside the laser: what to cut from
 * which colour of material, what to colour by hand, how one ornament goes
 * together step by step, and every ornament as it looks finished.
 *
 * Self-contained HTML: no script, no font, no request. The pictures are drawn
 * from the plans the cut files are written from, so the two cannot disagree.
 * Each piece of each ornament is written once and placed with `<use>`.
 */
export function assemblyGuide(input: GuideInput, options: GuideOptions): string {
  const { text, colours } = options;
  const say = (key: GuideKey, values?: MessageValues) => escapeXml(text(key, values));
  const swatch = (material: string) => `<i class="swatch" style="background:${colours.materials[material] ?? colours.fallback}"></i>`;
  const listed = (names: readonly string[]) => [...new Set(names)].map((name) => escapeXml(name)).join(", ");

  // Every piece once, in a store nothing is drawn from directly.
  const defs: string[] = [];
  const pictures = input.entries.map((entry, index) => {
    const pieces = stacked(entry.plan.pieces);
    pieces.forEach((piece, at) => defs.push(`<g id="o${index}p${at}">${pieceMarkup(piece, colours)}</g>`));
    return { entry, pieces, viewBox: viewBox(pieces), uses: pieces.map((_, at) => `<use href="#o${index}p${at}"/>`) };
  });
  const picture = (index: number, label: string, className = "pic") => {
    const drawn = pictures[index]!;
    return `<svg class="${className}" viewBox="${drawn.viewBox}" role="img" aria-label="${escapeXml(label)}">${drawn.uses.join("")}</svg>`;
  };

  const first = pictures[0];
  const body = first ? polygonBounds(first.entry.plan.frame.silhouette) : undefined;
  const facts: [string, string][] = [
    [say("factOrnaments"), String(input.entries.length)],
    ...(body ? [[say("factSize"), `${millimetres(body.maxX - body.minX)} × ${millimetres(body.maxY - body.minY)} mm`] as [string, string]] : []),
    [say("factThickness"), `${millimetres(options.thicknessMm)} mm`],
    [say("factSheet"), `${millimetres(input.sheetWidthMm)} × ${millimetres(input.sheetHeightMm)} mm`],
  ];

  // What is on a sheet, by name: the pieces of its material, the box's among them.
  const boxPieces = input.box?.pieces ?? [];
  const holds = (material: string) => listed([
    ...input.entries.flatMap((entry) => entry.plan.pieces.filter((piece) => piece.material === material).map((piece) => options.pieceName(piece, false))),
    ...boxPieces.filter((piece) => piece.material === material).map((piece) => options.pieceName(piece, true)),
  ]);
  // One row for each colour of material, with all of its files: a set not yet nested has six sheets of one colour.
  const materials = [...new Set(input.sheets.map((sheet) => sheet.material))];
  const sheetRows = materials.map((material) => {
    const sheets = input.sheets.filter((sheet) => sheet.material === material);
    const files = sheets.map((sheet) => `<code>sheets/${escapeXml(sheet.fileName)}</code>`).join(" ");
    const oversized = sheets.some((sheet) => sheet.oversized) ? ` <span class="warn">${say("cutOversized")}</span>` : "";
    return `<tr><td>${swatch(material)}${holds(material)}${oversized}</td><td class="files">${files}</td><td class="count">${sheets.reduce((total, sheet) => total + sheet.pieceCount, 0)}</td></tr>`;
  });

  // What is coloured by hand, once each: by the colour and the name it goes by.
  const hand = new Map<string, { material: string; name: string }>();
  for (const piece of [...input.entries.flatMap((entry) => entry.plan.pieces), ...(input.box?.lid ?? [])]) {
    for (const paint of piece.paints) {
      const name = paint.name ? options.paintName(paint.name) : "";
      if (!hand.has(`${paint.material}|${name}`)) hand.set(`${paint.material}|${name}`, { material: paint.material, name });
    }
  }
  const handKey = [...hand.values()].map((paint) => `<li>${swatch(paint.material)}${escapeXml(paint.name)}</li>`).join("");

  // One ornament going together: at each step what is already there, faint, and the piece that step adds.
  const order = first ? first.entry.plan.pieces.map((piece) => first.pieces.indexOf(piece)) : [];
  const steps = first
    ? first.entry.plan.pieces.map((piece, step) => {
        const name = options.pieceName(piece, false);
        // The name stands alone before the sentence, not inside it: a sentence built round a noun reads wrong in most languages.
        const sentence = piece.kind === "loose" ? say("stepLoose") : step === 0 ? say("stepBase") : say("stepPlate");
        const before = order.slice(0, step).sort((left, right) => left - right).map((at) => first.uses[at]).join("");
        return `<li><svg class="pic" viewBox="${first.viewBox}" role="img" aria-label="${escapeXml(name)}"><g class="ghost">${before}</g>${first.uses[order[step]!]}</svg><p><strong>${escapeXml(name)}.</strong> ${sentence}</p></li>`;
      })
    : [];
  const finished = first ? `<li>${picture(0, options.itemLabel(first.entry.item))}<p>${say("stepColour")}</p></li>` : "";

  const box = input.box;
  const lid = box ? stacked(box.lid) : [];
  const boxSection = box
    ? `<div class="keep"><h2>${say("boxHeading")}</h2><div class="box"><div><p>${say("boxFacts", { width: millimetres(box.layout.lid.widthMm), depth: millimetres(box.layout.lid.depthMm), height: millimetres(box.layout.heightMm), stacks: box.layout.stacks, count: box.layout.perStack })}</p><ol class="plain"><li>${say("boxWalls")}</li><li>${say("boxRim")}</li><li>${say("boxLid")}</li></ol></div>${lid.length ? `<svg class="pic" viewBox="${viewBox(lid)}" role="img" aria-label="${say("boxHeading")}">${lid.map((piece) => pieceMarkup(piece, colours)).join("")}</svg>` : ""}</div></div>`
    : "";

  return [
    `<!doctype html><html lang="${escapeXml(options.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeXml(input.title)}: ${say("heading")}</title><style>${STYLES}</style></head><body><main>`,
    `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${defs.join("")}</defs></svg>`,
    `<div class="cover"><div><h1>${escapeXml(input.title)}</h1><p class="sub">${say("heading")}</p><dl class="facts">${facts.map(([term, value]) => `<dt>${term}</dt><dd>${escapeXml(value)}</dd>`).join("")}</dl><p class="noprint">${say("printHint")}</p></div>${first ? picture(0, options.itemLabel(first.entry.item), "pic hero") : ""}</div>`,
    `<h2>${say("cutHeading")}</h2><p>${say("cutIntro")}</p><table><thead><tr><th>${say("cutHolds")}</th><th>${say("cutFile")}</th><th>${say("cutPieces")}</th></tr></thead><tbody>${sheetRows.join("")}</tbody></table><p>${say("cutSingles")}</p>`,
    `<div class="keep"><h2>${say("colourHeading")}</h2><p>${say("colourSheets")}</p>${handKey ? `<p>${say("colourHand")}</p><ul class="key">${handKey}</ul>` : ""}</div>`,
    `<h2>${say("assembleHeading")}</h2><p>${say("assembleIntro")}</p><p>${say("stepSort")}</p><ol class="steps">${steps.join("")}${finished}</ol>`,
    `<h2>${say("setHeading")}</h2><p>${say("setIntro")}</p><ul class="set">${pictures.map((drawn, index) => `<li>${picture(index, options.itemLabel(drawn.entry.item))}${escapeXml(options.itemLabel(drawn.entry.item))}</li>`).join("")}</ul>`,
    boxSection,
    input.attribution?.trim() ? `<footer>${escapeXml(input.attribution.trim())}</footer>` : "",
    `</main></body></html>`,
  ].join("\n");
}
