import { describe, expect, it } from "vitest";
import { circle, rectangle, solid } from "../geometry/shapes.ts";
import type { OrnamentDesign } from "../module/contract.ts";
import { planOrnament, type PlanPiece } from "../ornament/stack.ts";
import { createProjectConfig, DEFAULT_FRAME, type FrameConfigV1 } from "../project/config.ts";
import { exportPackage } from "./package.ts";
import { planSheets } from "./sheet-nest/plan-sheets.ts";
import { rectangleEngine } from "./sheet-nest/rectangles.ts";
import { materialSheets, sheetJobs, type SetEntry } from "./sheets.ts";

const frame: FrameConfigV1 = { ...DEFAULT_FRAME, shape: "disc", sizeMm: 60 };

// Each ornament: a water inlay and two sand inlays.
const design: OrnamentDesign = {
  regions: [
    { id: "water", name: "Water", layer: "frame", attach: "glue", material: "water", polygons: [solid(circle({ x: -10, y: 0 }, 6))] },
    { id: "sand", name: "Sand", layer: "frame", attach: "glue", material: "sand", polygons: [solid(circle({ x: 8, y: -8 }, 3)), solid(circle({ x: 8, y: 8 }, 3))] },
  ],
  engravings: [],
  texts: [],
};

const entries: SetEntry[] = Array.from({ length: 12 }, (_, index) => ({ item: { id: `hole-${index + 1}`, label: `Hole ${index + 1}` }, plan: planOrnament(design, frame) }));
const stock = { kerfMm: 0.15, sheetWidthMm: 300, sheetHeightMm: 200 };
const ids = (svg: string) => [...svg.matchAll(/<g id="([a-z0-9-]+)" data-name/g)].map((match) => match[1]!);

describe("materialSheets", () => {
  const sheets = materialSheets(entries, stock);

  it("sorts every piece of the set onto sheets of one material each", () => {
    expect([...new Set(sheets.map((sheet) => sheet.material))]).toEqual(["back", "frame", "water", "sand"]);
    expect(sheets.reduce((sum, sheet) => sum + sheet.pieceCount, 0)).toBe(12 * 5);
    for (const sheet of sheets) {
      const materials = new Set([...sheet.svg.matchAll(/data-material="([^"]+)"/g)].map((match) => match[1]));
      expect([...materials]).toEqual([sheet.material]);
    }
  });

  it("starts another sheet when the stock is full", () => {
    // A 60 mm disc with its hanger: four across and two down on 300 x 200.
    const backs = sheets.filter((sheet) => sheet.material === "back");
    expect(backs.map((sheet) => sheet.pieceCount)).toEqual([8, 4]);
    expect(backs.map((sheet) => sheet.index)).toEqual([1, 2]);
    expect(backs.every((sheet) => sheet.widthMm === 300 && sheet.heightMm === 200 && !sheet.oversized)).toBe(true);
  });

  it("keeps every piece inside its sheet", () => {
    for (const sheet of sheets) {
      const numbers = [...sheet.svg.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)];
      expect(numbers.length).toBeGreaterThan(0);
      for (const [, x, y] of numbers) {
        expect(Number(x)).toBeGreaterThanOrEqual(0);
        expect(Number(x)).toBeLessThanOrEqual(sheet.widthMm);
        expect(Number(y)).toBeGreaterThanOrEqual(0);
        expect(Number(y)).toBeLessThanOrEqual(sheet.heightMm);
      }
    }
  });

  it("gives ids that say which ornament a piece belongs to, and labels loose clusters", () => {
    const sand = sheets.find((sheet) => sheet.material === "sand")!;
    expect(ids(sand.svg)).toContain("hole-7-sand-1");
    expect(ids(sand.svg)).toContain("hole-7-sand-2");
    expect(new Set(ids(sand.svg)).size).toBe(24);
    expect(sand.svg).toContain(`<g id="hole-7-sand-label">`);
    // Plates need no label: there is one per ornament and the caption is on it.
    expect(sheets.find((sheet) => sheet.material === "back")!.svg).not.toContain("-label");
  });

  it("enlarges a sheet and says so when a piece is bigger than the stock", () => {
    const small = materialSheets(entries.slice(0, 2), { ...stock, sheetWidthMm: 50, sheetHeightMm: 50 });
    const backs = small.filter((sheet) => sheet.material === "back");
    expect(backs).toHaveLength(2);
    expect(backs.every((sheet) => sheet.oversized && sheet.widthMm > 60 && sheet.heightMm > 60)).toBe(true);
    expect(small.filter((sheet) => sheet.material === "water").every((sheet) => !sheet.oversized)).toBe(true);
  });
});

describe("names that read alike once made safe", () => {
  // Two materials that differ only in spelling, and two ornaments whose ids are in a script `safeName` cannot spell.
  const twoGreens: OrnamentDesign = {
    regions: [
      { id: "a", name: "A", layer: "frame", attach: "glue", material: "Light Green", polygons: [solid(circle({ x: -10, y: 0 }, 5))] },
      { id: "b", name: "B", layer: "frame", attach: "glue", material: "light-green", polygons: [solid(circle({ x: 10, y: 0 }, 5))] },
    ],
    engravings: [],
    texts: [],
  };
  const alike: SetEntry[] = ["一番", "二番", "Hole 1", "hole-1"].map((id) => ({ item: { id, label: id }, plan: planOrnament(twoGreens, frame) }));

  it("gives every sheet its own file name", () => {
    const sheets = materialSheets(alike, stock);
    expect(sheets.map((sheet) => `${sheet.material}: ${sheet.fileName}`)).toEqual(["back: back-1.svg", "frame: frame-1.svg", "Light Green: light-green-1.svg", "light-green: light-green-2-1.svg"]);
    const paths = exportPackage(alike, { ...stock, title: "Alike" }).map((file) => file.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toContain("sheets/light-green-1.svg");
    expect(paths).toContain("sheets/light-green-2-1.svg");
    expect(exportPackage(alike, { ...stock, title: "Alike" })[0]!.text).toContain("sheets/light-green-2-1.svg  4 piece(s)");
  });

  it("gives every element of a sheet its own id, and the same ornament the same name on every sheet", () => {
    const sheets = materialSheets(alike, stock);
    for (const sheet of sheets) {
      const all = [...sheet.svg.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
      expect(all.length).toBeGreaterThan(0);
      expect(new Set(all).size).toBe(all.length);
    }
    expect(ids(sheets[0]!.svg).sort()).toEqual(["hole-1-2-back", "hole-1-back", "ornament-2-back", "ornament-back"]);
    expect(ids(sheets[2]!.svg).sort()).toEqual(["hole-1-2-a", "hole-1-a", "ornament-2-a", "ornament-a"]);
    // Asked twice, the same answer.
    expect(materialSheets(alike, stock).map((sheet) => sheet.svg)).toEqual(sheets.map((sheet) => sheet.svg));
  });
});

describe("sheets drawn from a nesting plan", () => {
  const coordinates = (svg: string) => [...svg.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));
  const jobs = sheetJobs(entries, stock);
  const backs = jobs.find((job) => job.material === "back")!;

  it("makes one job per material, with a part for each ornament's pieces of it", () => {
    expect(jobs.map((job) => `${job.material}: ${job.parts.length}`)).toEqual(["back: 12", "frame: 12", "water: 12", "sand: 12"]);
    expect(backs.parts[6]!.id).toBe("hole-7/1");
    expect(backs.parts.every((part) => part.orientationsDeg.join() === "0,180")).toBe(true);
    // Asked again, the same key; for other stock, another.
    expect(sheetJobs(entries, stock).map((job) => job.jobKey)).toEqual(jobs.map((job) => job.jobKey));
    expect(sheetJobs(entries, { ...stock, sheetWidthMm: 301 })[0]!.jobKey).not.toBe(jobs[0]!.jobKey);
  });

  it("is packed by bounding boxes until a plan is handed in", () => {
    const sheets = materialSheets(entries, stock);
    expect(sheets.every((sheet) => !sheet.searched && sheet.method === "rectangles")).toBe(true);
  });

  it("draws a material's sheets from its plan, pieces turned as the plan turns them", () => {
    // Every other back plate turned half a turn, on a grid of four across and two down.
    const placements = backs.parts.map((part, index) => {
      const turned = index % 2 === 1;
      const xs = part.outline.map((point) => point.x);
      const ys = part.outline.map((point) => point.y);
      const left = 3 + (index % 4) * 70;
      const top = 3 + (Math.floor(index / 4) % 2) * 80;
      return { sheet: Math.floor(index / 8), partId: part.id, rotationDeg: turned ? 180 : 0, xMm: turned ? left + Math.max(...xs) : left - Math.min(...xs), yMm: turned ? top + Math.max(...ys) : top - Math.min(...ys) };
    });
    const plan = {
      jobKey: backs.jobKey,
      engine: { name: "sparrow" as const },
      final: true,
      elapsedMs: 1,
      sheets: [0, 1].map((sheet) => ({ method: "sparrow" as const, usedWidthMm: 290, placements: placements.filter((placement) => placement.sheet === sheet).map(({ partId, rotationDeg, xMm, yMm }) => ({ partId, rotationDeg, xMm, yMm })) })),
    };
    const sheets = materialSheets(entries, stock, [plan]);
    const drawn = sheets.filter((sheet) => sheet.material === "back");
    expect(drawn.map((sheet) => [sheet.pieceCount, sheet.searched, sheet.method])).toEqual([[8, true, "sparrow"], [4, true, "sparrow"]]);
    for (const sheet of drawn) {
      for (const point of coordinates(sheet.svg)) {
        expect(point.x).toBeGreaterThanOrEqual(2.999);
        expect(point.x).toBeLessThanOrEqual(297.001);
        expect(point.y).toBeGreaterThanOrEqual(2.999);
        expect(point.y).toBeLessThanOrEqual(197.001);
      }
    }
    // The pieces come in the set's order whatever the plan's, and the other materials are untouched.
    expect(ids(drawn[0]!.svg)).toEqual(Array.from({ length: 8 }, (_, index) => `hole-${index + 1}-back`));
    expect(sheets.filter((sheet) => sheet.material !== "back").every((sheet) => !sheet.searched)).toBe(true);
    expect(drawn[0]!.svg).not.toBe(materialSheets(entries, stock).find((sheet) => sheet.material === "back")!.svg);
    expect(exportPackage(entries, { ...stock, title: "Pine", nestPlans: [plan] })[0]!.text).toContain("Nested with sparrow");
    expect(exportPackage(entries, { ...stock, title: "Pine" })[0]!.text).not.toContain("Nested with sparrow");
  });

  it("uses what a search returns", async () => {
    const plans = await Promise.all(jobs.map((job) => planSheets(job.parts, job.settings, { engine: rectangleEngine, budgetMs: 10, scope: job.material })));
    const sheets = materialSheets(entries, stock, plans);
    expect(sheets.every((sheet) => sheet.searched)).toBe(true);
    expect(sheets.reduce((sum, sheet) => sum + sheet.pieceCount, 0)).toBe(12 * 5);
  });

  it("ignores a plan made for other stock, and one whose pieces overlap", async () => {
    const other = sheetJobs(entries, { ...stock, sheetWidthMm: 400 }).find((job) => job.material === "back")!;
    const stale = await planSheets(other.parts, other.settings, { engine: rectangleEngine, budgetMs: 10, scope: "back" });
    expect(materialSheets(entries, stock, [stale]).some((sheet) => sheet.searched)).toBe(false);
    const heaped = { jobKey: backs.jobKey, engine: { name: "sparrow" as const }, final: true, elapsedMs: 1, sheets: [{ method: "sparrow" as const, usedWidthMm: 100, placements: backs.parts.map((part) => ({ partId: part.id, rotationDeg: 0, xMm: 50, yMm: 50 })) }] };
    expect(materialSheets(entries, stock, [heaped]).map((sheet) => sheet.svg)).toEqual(materialSheets(entries, stock).map((sheet) => sheet.svg));
  });

  it("turns a box panel a quarter when that is the only way it fits, and never an ornament's piece", () => {
    const panel: PlanPiece = { id: "wall", name: "Wall", layer: "frame", kind: "plate", material: "frame", polygons: [solid(rectangle(0, 0, 250, 40))], scores: [], fills: [], texts: [], paints: [] };
    const tall = { ...stock, sheetWidthMm: 100, sheetHeightMm: 300 };
    const [box] = materialSheets([{ item: { id: "box", label: "Box" }, plan: { pieces: [panel] }, separate: true }], tall);
    expect(box!.oversized).toBe(false);
    const xs = coordinates(box!.svg).map((point) => point.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(40 + stock.kerfMm, 2);
    const [kept] = materialSheets([{ item: { id: "hole-1", label: "Hole 1" }, plan: { pieces: [panel] } }], tall);
    expect(kept!.oversized).toBe(true);
    expect(kept!.widthMm).toBeGreaterThan(250);
  });
});

describe("exportPackage", () => {
  it("ships a file per ornament, the sheets, and the notes that go with them", () => {
    const files = exportPackage(entries, { ...stock, title: "Pine Hollow", attribution: "Map data (c) OpenStreetMap contributors", project: createProjectConfig("golf", { seed: 7 }) });
    const paths = files.map((file) => file.path);
    expect(paths.slice(0, 3)).toEqual(["README.txt", "ATTRIBUTION.txt", "project.json"]);
    expect(paths).toContain("ornaments/01-hole-1.svg");
    expect(paths).toContain("ornaments/12-hole-12.svg");
    expect(paths).toContain("sheets/back-2.svg");
    expect(new Set(paths).size).toBe(paths.length);

    const readme = files[0]!.text;
    expect(readme).toContain("12 ornament(s)");
    expect(readme).toContain("300 x 200 mm");
    expect(readme).toContain("sheets/sand-1.svg  24 piece(s)");
    expect(JSON.parse(files[2]!.text)).toMatchObject({ version: 1, moduleId: "golf" });
  });

  it("writes the data credit into every drawing, since a file is often passed on alone", () => {
    const credited = exportPackage(entries.slice(0, 2), { ...stock, title: "Pine", attribution: "Map data © OpenStreetMap contributors <ODbL>" });
    const drawings = credited.filter((file) => file.path.endsWith(".svg"));
    expect(drawings.length).toBeGreaterThan(3);
    for (const file of drawings) expect(file.text, file.path).toContain("<desc>Map data © OpenStreetMap contributors &lt;ODbL&gt;</desc>");
    // No credit, no description.
    expect(exportPackage(entries.slice(0, 1), { ...stock, title: "Pine" }).some((file) => file.text.includes("<desc>"))).toBe(false);
  });

  it("leaves out what it was not given, and flags stock that is too small", () => {
    const files = exportPackage(entries.slice(0, 1), { ...stock, sheetWidthMm: 40, sheetHeightMm: 40, title: "One" });
    expect(files.map((file) => file.path)).not.toContain("ATTRIBUTION.txt");
    expect(files.map((file) => file.path)).not.toContain("project.json");
    expect(files[0]!.text).toContain("LARGER THAN YOUR STOCK");
  });
});
