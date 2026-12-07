import { describe, expect, it } from "vitest";
import { createProjectConfig, DEFAULT_FRAME, parseProjectConfig } from "./config.ts";

describe("project config", () => {
  it("round-trips a new project through JSON", () => {
    const project = createProjectConfig("golf", { courseName: "Pine Hills", holeCount: "18" });
    expect(parseProjectConfig(JSON.parse(JSON.stringify(project)))).toEqual(project);
  });

  it("clamps the frame and drops values that are not parameters", () => {
    const parsed = parseProjectConfig({ version: 1, moduleId: "golf", frame: { shape: "star", sizeMm: 900, kerfMm: -1 }, params: { ok: 1, nested: { no: true }, list: [1] } });
    expect(parsed.frame).toEqual({ ...DEFAULT_FRAME, sizeMm: 150, kerfMm: 0 });
    expect(parsed.params).toEqual({ ok: 1 });
  });

  it("reads a number written as text, and still falls back on what is not a number or a known shape", () => {
    const parsed = parseProjectConfig({ version: 1, moduleId: "golf", frame: { shape: "hexagon", sizeMm: "120", thicknessMm: " 4.5 ", kerfMm: "0.2mm" } });
    expect(parsed.frame).toEqual({ shape: "hexagon", sizeMm: 120, thicknessMm: 4.5, kerfMm: DEFAULT_FRAME.kerfMm });
    expect(parseProjectConfig({ version: 1, moduleId: "golf", frame: { shape: "Hexagon", sizeMm: "", thicknessMm: "900", kerfMm: true } }).frame).toEqual({ ...DEFAULT_FRAME, thicknessMm: 6 });
  });

  it("keeps whether a box is wanted, and leaves it out of a project that never said", () => {
    const base = { version: 1, moduleId: "golf" };
    expect(parseProjectConfig({ ...base, box: { include: false, colour: "red" } }).box).toEqual({ include: false });
    expect(parseProjectConfig(base)).not.toHaveProperty("box");
    expect(parseProjectConfig({ ...base, box: { include: "yes" } })).not.toHaveProperty("box");
  });

  it("refuses versions and shapes it cannot interpret", () => {
    expect(() => parseProjectConfig({ version: 2, moduleId: "golf" })).toThrow(/Unsupported project version: 2/);
    expect(() => parseProjectConfig({ version: 1 })).toThrow(/no moduleId/);
    expect(() => parseProjectConfig(null)).toThrow(/Unsupported project version/);
  });
});
