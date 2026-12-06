import { describe, expect, it } from "vitest";
import { polygonArea, polygonBounds } from "../geometry/shapes.ts";
import { missingCharacters, outlineText, textWidth } from "./outline.ts";

describe("text outlines", () => {
  it("draws letters with their counters", () => {
    // An "o" is a ring: one shape with one hole. An "i" is two shapes: stem and dot.
    const o = outlineText("o", 10, 0, 0);
    expect(o).toHaveLength(1);
    expect(o[0]?.holes).toHaveLength(1);
    expect(outlineText("i", 10, 0, 0)).toHaveLength(2);
    expect(outlineText("B", 10, 0, 0)[0]?.holes).toHaveLength(2);
  });

  it("sets a line centred on x with its baseline at y", () => {
    const bounds = polygonBounds(outlineText("HHHH", 10, 30, 50));
    expect((bounds.minX + bounds.maxX) / 2).toBeCloseTo(30, 0);
    // Capitals stand on the baseline and rise by the cap height: 0.7 em in Lora.
    expect(bounds.maxY).toBeCloseTo(50, 5);
    expect(bounds.minY).toBeCloseTo(43, 5);
  });

  it("hangs descenders below the baseline", () => {
    expect(polygonBounds(outlineText("g", 10, 0, 0)).maxY).toBeGreaterThan(1.5);
  });

  it("scales with size, and measures what it draws", () => {
    expect(textWidth("Pine Hollow", 8)).toBeCloseTo(2 * textWidth("Pine Hollow", 4), 9);
    expect(polygonArea(outlineText("Golf", 8, 0, 0))).toBeCloseTo(4 * polygonArea(outlineText("Golf", 4, 0, 0)), 1);
    const drawn = polygonBounds(outlineText("Hole 7", 6, 0, 0));
    // Ink is a little narrower than the advance: side bearings at both ends.
    expect(drawn.maxX - drawn.minX).toBeLessThan(textWidth("Hole 7", 6));
    expect(drawn.maxX - drawn.minX).toBeGreaterThan(textWidth("Hole 7", 6) * 0.9);
  });

  it("covers accented Latin and the caption's separator", () => {
    expect(missingCharacters("Château de Chailly · Älvkarleby · Łódź")).toEqual([]);
    expect(outlineText("·", 10, 0, 0)).toHaveLength(1);
  });

  it("reports what it cannot draw and leaves a gap for it", () => {
    expect(missingCharacters("St Andrews 聖 ⛳ 聖")).toEqual(["聖", "⛳"]);
    expect(outlineText("聖", 10, 0, 0)).toEqual([]);
    expect(textWidth("a聖b", 10)).toBeCloseTo(textWidth("a b", 10), 1);
  });

  it("draws nothing for an empty or blank line", () => {
    expect(outlineText("", 10, 0, 0)).toEqual([]);
    expect(outlineText("   ", 10, 0, 0)).toEqual([]);
  });
});
