import { describe, expect, it } from "vitest";
import { clipPolygons, offsetPolygons } from "../geometry/clip.ts";
import { circle, rectangle, solid } from "../geometry/shapes.ts";
import type { Point2D } from "../types.ts";
import { outlineSteps } from "./arcs.ts";
import { curvedPathData } from "./svg-primitives.ts";

const arcs = (points: readonly Point2D[], closed = true) => outlineSteps(points, closed).steps.filter((step) => step.kind === "arc");
const lines = (points: readonly Point2D[], closed = true) => outlineSteps(points, closed).steps.filter((step) => step.kind === "line");

describe("outlineSteps", () => {
  it("writes a circle as a few arcs of its own radius, and ends where it began", () => {
    for (const [radius, segments] of [[45, 96], [3, 48], [1.2, 32]] as const) {
      const ring = circle({ x: 10, y: -4 }, radius, segments);
      const { start, steps } = outlineSteps(ring, true);
      expect(steps.every((step) => step.kind === "arc"), `r ${radius}`).toBe(true);
      expect(steps.length, `r ${radius}`).toBeLessThanOrEqual(4);
      for (const step of steps) if (step.kind === "arc") expect(step.radius, `r ${radius}`).toBeCloseTo(radius, 3);
      expect(steps.at(-1)!.to, `r ${radius}`).toEqual(start);
    }
  });

  it("goes the way the points go", () => {
    const ring = circle({ x: 0, y: 0 }, 20);
    const one = arcs(ring)[0]!;
    const other = arcs([...ring].reverse())[0]!;
    expect(one.kind === "arc" && other.kind === "arc" && one.clockwise !== other.clockwise).toBe(true);
  });

  it("leaves straight edges as lines", () => {
    expect(arcs(rectangle(0, 0, 30, 20))).toEqual([]);
    // Points along a straight edge are on no circle.
    expect(arcs([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 15, y: 0 }, { x: 20, y: 0 }, { x: 25, y: 0 }, { x: 25, y: 10 }])).toEqual([]);
    // A hexagon's corners are on a circle and far apart round it: it is a hexagon.
    expect(arcs(circle({ x: 0, y: 0 }, 30, 6))).toEqual([]);
  });

  it("finds the arcs of a ring that has been through clipping and a kerf offset", () => {
    // A ring with a flat cut across its foot, grown by half a kerf: what a frame plate's outline is.
    const ring = clipPolygons([{ outer: circle({ x: 0, y: 0 }, 45), holes: [circle({ x: 0, y: 0 }, 38)] }], [solid(rectangle(-50, -50, 50, 30))], "intersection");
    const cut = offsetPolygons(ring, 0.075, "miter");
    expect(cut).toHaveLength(1);
    const outer = outlineSteps(cut[0]!.outer, true).steps;
    // The outline is a C: the outer arc, the inner arc and the two flats that join them. A dozen commands, not two hundred lines.
    expect(cut[0]!.outer.length).toBeGreaterThan(120);
    expect(outer.length).toBeLessThanOrEqual(12);
    const radii = outer.flatMap((step) => (step.kind === "arc" ? [step.radius] : []));
    expect(radii.every((radius) => Math.abs(radius - 45.075) < 0.01 || Math.abs(radius - 37.925) < 0.01)).toBe(true);
    expect(radii.some((radius) => radius > 45)).toBe(true);
    expect(radii.some((radius) => radius < 38)).toBe(true);
    // One radius for each arc, however many commands carry it.
    expect(new Set(radii.map((radius) => radius.toFixed(2))).size).toBe(2);
    expect(outer.filter((step) => step.kind === "line").length).toBeLessThanOrEqual(8);
  });

  it("writes an arc whole when the outline starts part-way round it", () => {
    // A stadium: two half circles and two straights. Started in the middle of one of the half circles.
    const half = (centreX: number, from: number) => Array.from({ length: 25 }, (_, index) => ({ x: centreX + 10 * Math.cos(from + (index / 24) * Math.PI), y: 10 * Math.sin(from + (index / 24) * Math.PI) }));
    const stadium = [...half(20, -Math.PI / 2), ...half(-20, Math.PI / 2)];
    const turned = [...stadium.slice(12), ...stadium.slice(0, 12)];
    expect(arcs(stadium).length).toBe(arcs(turned).length);
    expect(lines(turned)).toHaveLength(2);
  });

  it("leaves an open line open", () => {
    const quarter = Array.from({ length: 13 }, (_, index) => ({ x: 20 * Math.cos((index / 12) * (Math.PI / 2)), y: 20 * Math.sin((index / 12) * (Math.PI / 2)) }));
    const { start, steps } = outlineSteps(quarter, false);
    expect(start).toEqual(quarter[0]);
    expect(steps).toHaveLength(1);
    expect(steps[0]!.to).toEqual(quarter.at(-1));
  });
});

describe("curvedPathData", () => {
  it("writes arcs as arc commands and everything else as before", () => {
    expect(curvedPathData(rectangle(0, 0, 30, 20), true)).toBe("M0 0 L30 0 L30 20 L0 20 Z");
    expect(curvedPathData([{ x: 0, y: 0 }, { x: 10, y: 0.5 }, { x: 10, y: 10 }])).toBe("M0 0 L10 0.5 L10 10");
    const data = curvedPathData(circle({ x: 0, y: 0 }, 20), true);
    expect(data).toMatch(/^M20 0( A20 20 0 0 1 -?[\d.]+ -?[\d.]+)+ Z$/);
    expect(data).not.toContain("L");
  });
});
