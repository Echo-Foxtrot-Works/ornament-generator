import { readFileSync } from "node:fs";
import { DEFAULT_FRAME, materialSheets, planOrnament, planSheets, rectangleSheets, sheetJobs, verifySheets, type NestPlan, type SetEntry, type StripEngine } from "@ornaments/core";
import { describe, expect, it } from "vitest";
import { loadNestEngineSync } from "./index.ts";

// The committed engine driving core's sheet planner end to end, as the studio's nest worker does.
const nest = loadNestEngineSync(readFileSync(new URL("../pkg/topostack_nest_wasm_bg.wasm", import.meta.url)));
const sparrow: StripEngine = { name: "sparrow", info: nest.info, pack: (job) => nest.pack(job) };

describe("sheet planning with sparrow", () => {
  it("fits a set of discs on fewer sheets than their bounding boxes need, every layout valid", async () => {
    const plan = planOrnament({ regions: [], engravings: [], texts: [] }, { ...DEFAULT_FRAME, shape: "disc", sizeMm: 60 });
    const entries: SetEntry[] = Array.from({ length: 18 }, (_, index) => ({ item: { id: `hole-${index + 1}`, label: `Hole ${index + 1}` }, plan }));
    const stock = { kerfMm: 0.15, sheetWidthMm: 300, sheetHeightMm: 200 };
    const job = sheetJobs(entries, stock).find((candidate) => candidate.material === "back")!;
    const boxes = rectangleSheets(job.parts, job.settings);
    const drafts: NestPlan[] = [];
    const nested = await planSheets(job.parts, job.settings, { engine: sparrow, budgetMs: 6000, scope: job.material, onPlan: (draft) => drafts.push(draft) });

    expect(job.parts).toHaveLength(18);
    expect(verifySheets(job.parts, nested.sheets, job.settings)).toEqual([]);
    expect(nested.final).toBe(true);
    expect(nested.engine.jaguaVersion).toBe("0.8.3");
    // Eight to a sheet by their boxes; staggered, with every other one turned, the discs go closer.
    expect(boxes).toHaveLength(3);
    expect(nested.sheets).toHaveLength(2);
    expect(nested.sheets.some((sheet) => sheet.method === "sparrow")).toBe(true);
    for (const draft of drafts) expect(verifySheets(job.parts, draft.sheets, job.settings)).toEqual([]);
    // The budget, plus at most the minimum probe that may start just before the deadline.
    expect(nested.elapsedMs).toBeLessThan(6000 + 1500);

    // And the plan is what the sheets are then drawn from.
    const sheets = materialSheets(entries, stock, [nested]).filter((sheet) => sheet.material === "back");
    expect(sheets.map((sheet) => sheet.searched)).toEqual([true, true]);
    expect(sheets.reduce((sum, sheet) => sum + sheet.pieceCount, 0)).toBe(18);
  }, 60_000);
});
