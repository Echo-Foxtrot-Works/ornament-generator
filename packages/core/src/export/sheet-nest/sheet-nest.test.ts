import { describe, expect, it } from "vitest";
import { circle, convexHull, polygonArea, rectangle, solid } from "../../geometry/shapes.ts";
import { nestJobKey, type NestPart, type NestPlan, type NestSettings, type StripEngine } from "./engine.ts";
import { planSheets, rectangleSheets, SheetNestError } from "./plan-sheets.ts";
import { packRectangles, rectangleEngine } from "./rectangles.ts";
import { rotatedBounds, transformPoints } from "./transform.ts";
import { fitsSheet, verifySheets } from "./verify.ts";

const settings: NestSettings = { sheetWidthMm: 200, sheetHeightMm: 100, marginMm: 3, spacingMm: 2, seed: 1 };
const part = (id: string, outline: { x: number; y: number }[], orientationsDeg = [0, 180]): NestPart => ({ id, label: id, outline, areaMm2: polygonArea([solid(outline)]), orientationsDeg });
const discs = (count: number, radius = 20) => Array.from({ length: count }, (_, index) => part(`disc-${index + 1}`, circle({ x: 0, y: 0 }, radius, 32)));

describe("convexHull", () => {
  it("drops the points inside and on the edges", () => {
    const hull = convexHull([...rectangle(0, 0, 10, 6), { x: 5, y: 3 }, { x: 5, y: 0 }, { x: 0, y: 0 }]);
    expect(hull).toHaveLength(4);
    expect(polygonArea([solid(hull)])).toBeCloseTo(60);
  });
});

describe("transforms", () => {
  it("turns by quarter turns without rounding error", () => {
    expect(transformPoints([{ x: 3, y: 1 }], { rotationDeg: 90, x: 10, y: 20 })).toEqual([{ x: 9, y: 23 }]);
    expect(transformPoints([{ x: 3, y: 1 }], { rotationDeg: 180, x: 0, y: 0 })).toEqual([{ x: -3, y: -1 }]);
    expect(rotatedBounds(rectangle(0, 0, 30, 10), 270)).toEqual({ minX: 0, minY: -30, maxX: 10, maxY: 0 });
  });
});

describe("packRectangles", () => {
  it("keeps boxes inside the strip and apart, and reports what did not fit", () => {
    const items = [rectangle(0, 0, 40, 30), rectangle(5, 5, 45, 35), rectangle(0, 0, 40, 30), rectangle(0, 0, 10, 200)].map((ring) => ({ outline: ring.map((point) => [point.x, point.y] as [number, number]), orientationsDeg: [0] }));
    const packed = packRectangles(items, 64, 2, 100);
    expect(packed.unplaced).toEqual([3]);
    expect(packed.placements.map((placement) => placement.index)).toEqual([0, 1, 2]);
    // Two down (30 + 2 + 30 fits 64), then a second column.
    expect(packed.stripWidth).toBe(82);
    for (const placement of packed.placements) {
      const bounds = rotatedBounds(items[placement.index]!.outline.map(([x, y]) => ({ x: x + placement.x, y: y + placement.y })), 0);
      expect(bounds.minX).toBeGreaterThanOrEqual(0);
      expect(bounds.minY).toBeGreaterThanOrEqual(0);
      expect(bounds.maxY).toBeLessThanOrEqual(64);
    }
  });

  it("turns a part that only fits turned", () => {
    const tall = [{ outline: rectangle(0, 0, 20, 90).map((point) => [point.x, point.y] as [number, number]), orientationsDeg: [0, 90] }];
    const packed = packRectangles(tall, 50, 2);
    expect(packed.placements[0]!.rotationDeg).toBe(90);
    expect(() => rectangleEngine.pack({ items: [{ ...tall[0]!, orientationsDeg: [0] }], stripHeight: 50, spacing: 2, timeLimitMs: 1, seed: 1 })).toThrow(/taller than the strip/);
  });
});

describe("rectangleSheets and verifySheets", () => {
  it("lays every part out once, inside the margin and apart", () => {
    const parts = discs(9);
    const sheets = rectangleSheets(parts, settings);
    // 40 mm discs on 194 x 94 usable: four across, two down.
    expect(sheets.map((sheet) => sheet.placements.length)).toEqual([8, 1]);
    expect(verifySheets(parts, sheets, settings)).toEqual([]);
  });

  it("says what is wrong with a bad layout", () => {
    const parts = discs(2);
    const at = (partId: string, xMm: number, yMm: number, rotationDeg = 0) => ({ partId, xMm, yMm, rotationDeg });
    const sheet = (...placements: ReturnType<typeof at>[]) => [{ placements, usedWidthMm: 200, method: "sparrow" as const }];
    expect(verifySheets(parts, sheet(at("disc-1", 30, 30), at("disc-2", 71, 30)), settings)).toEqual(["Sheet 1: disc-1 and disc-2 are closer than the spacing."]);
    expect(verifySheets(parts, sheet(at("disc-1", 30, 30), at("disc-2", 72.5, 30)), settings)).toEqual([]);
    expect(verifySheets(parts, sheet(at("disc-1", 20, 30), at("disc-2", 100, 30)), settings)).toEqual(["Sheet 1: disc-1 reaches past the sheet margin."]);
    expect(verifySheets(parts, sheet(at("disc-1", 30, 30)), settings)).toEqual(["disc-2 is not on any sheet."]);
    expect(verifySheets(parts, sheet(at("disc-1", 30, 30), at("disc-2", 100, 30, 90)), settings)).toEqual(["Sheet 1: disc-2 is turned 90°, which it may not be."]);
  });

  it("knows a part no sheet can hold", () => {
    const wide = part("wide", rectangle(0, 0, 150, 96));
    expect(fitsSheet(wide, settings)).toBe(false);
    expect(fitsSheet({ ...wide, outline: rectangle(0, 0, 150, 94) }, settings)).toBe(true);
    // Turned a quarter it fits a tall sheet.
    expect(fitsSheet({ ...wide, orientationsDeg: [0, 90] }, { ...settings, sheetWidthMm: 110, sheetHeightMm: 160 })).toBe(true);
    expect(() => rectangleSheets([wide], settings)).toThrow(SheetNestError);
  });
});

describe("planSheets", () => {
  // A stand-in for sparrow that packs as tightly as the bounding boxes allow, at once.
  const boxes: StripEngine = { name: "sparrow", info: { sparrowRev: "test" }, pack: (job) => rectangleEngine.pack(job) };
  const clock = () => {
    let time = 0;
    return () => (time += 5);
  };

  it("returns the bounding-box layout from the bounding-box engine, as a final plan", async () => {
    const parts = discs(9);
    const drafts: NestPlan[] = [];
    const plan = await planSheets(parts, settings, { engine: rectangleEngine, budgetMs: 1000, onPlan: (draft) => drafts.push(draft) });
    expect(plan.final).toBe(true);
    expect(plan.engine.name).toBe("rectangles");
    expect(plan.sheets).toEqual(rectangleSheets(parts, settings));
    expect(plan.jobKey).toBe(nestJobKey(parts, settings));
    expect(drafts).toHaveLength(1);
  });

  it("fills sheets with what the engine fits, checks it, and never uses more sheets than the boxes do", async () => {
    const parts = discs(20);
    const drafts: NestPlan[] = [];
    const plan = await planSheets(parts, settings, { engine: boxes, budgetMs: 10_000, scope: "rough", now: clock(), onPlan: (draft) => drafts.push(draft) });
    expect(plan.final).toBe(true);
    expect(plan.engine).toEqual({ name: "sparrow", sparrowRev: "test" });
    expect(plan.jobKey).toBe(nestJobKey(parts, settings, "rough"));
    expect(verifySheets(parts, plan.sheets, settings)).toEqual([]);
    expect(plan.sheets.length).toBeLessThanOrEqual(drafts[0]!.sheets.length);
    // Every draft on the way is a layout that could be cut.
    for (const draft of drafts) expect(verifySheets(parts, draft.sheets, settings)).toEqual([]);
  });

  it("keeps the bounding boxes when the engine hands back a layout that does not hold", async () => {
    const parts = discs(6);
    const stacked: StripEngine = { name: "sparrow", pack: (job) => ({ stripWidth: 40, placements: job.items.map((_, index) => ({ index, rotationDeg: 0, x: 20, y: 20 })) }) };
    const plan = await planSheets(parts, settings, { engine: stacked, budgetMs: 10_000, now: clock() });
    expect(verifySheets(parts, plan.sheets, settings)).toEqual([]);
    expect(plan.sheets.every((sheet) => sheet.method === "rectangles")).toBe(true);
  });

  it("stops when it is told to, with a layout of everything", async () => {
    const parts = discs(20);
    const plan = await planSheets(parts, settings, { engine: boxes, budgetMs: 10_000, now: clock(), shouldStop: () => true });
    expect(plan.final).toBe(true);
    expect(verifySheets(parts, plan.sheets, settings)).toEqual([]);
  });

  it("refuses an empty job", async () => {
    await expect(planSheets([], settings, { engine: boxes, budgetMs: 10 })).rejects.toThrow(/no parts/);
  });
});

describe("nestJobKey", () => {
  it("changes with the shapes, the sheet and the scope, and with nothing else", () => {
    const parts = discs(3);
    const key = nestJobKey(parts, settings, "rough");
    expect(nestJobKey(discs(3), { ...settings }, "rough")).toBe(key);
    expect(nestJobKey(parts, settings, "rim")).not.toBe(key);
    expect(nestJobKey(parts, { ...settings, sheetWidthMm: 201 }, "rough")).not.toBe(key);
    expect(nestJobKey(discs(3, 21), settings, "rough")).not.toBe(key);
  });
});
