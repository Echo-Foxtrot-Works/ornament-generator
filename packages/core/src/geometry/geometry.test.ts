import { describe, expect, it } from "vitest";
import { clipLines, clipPolygons, offsetPolygons, unionPolygons } from "./clip.ts";
import { circle, polygonArea, polygonBounds, rectangle, solid } from "./shapes.ts";

const square = (minX: number, minY: number, size: number) => solid(rectangle(minX, minY, minX + size, minY + size));

describe("polygon booleans", () => {
  it("unions, intersects and subtracts overlapping squares", () => {
    const left = [square(0, 0, 10)];
    const right = [square(5, 0, 10)];
    expect(polygonArea(unionPolygons(left, right))).toBeCloseTo(150, 6);
    expect(polygonArea(clipPolygons(left, right, "intersection"))).toBeCloseTo(50, 6);
    expect(polygonArea(clipPolygons(left, right, "difference"))).toBeCloseTo(50, 6);
  });

  it("nests a hole inside its outer ring whatever way the input is wound", () => {
    const frame = clipPolygons([square(0, 0, 10)], [solid(rectangle(2, 2, 8, 8).reverse())], "difference");
    expect(frame).toHaveLength(1);
    expect(frame[0]?.holes).toHaveLength(1);
    expect(polygonArea(frame)).toBeCloseTo(64, 6);
  });
});

describe("offset", () => {
  it("grows the outside and shrinks holes", () => {
    const frame = clipPolygons([square(0, 0, 10)], [square(3, 3, 4)], "difference");
    const grown = offsetPolygons(frame, 1, "miter");
    expect(polygonBounds(grown)).toEqual({ minX: -1, minY: -1, maxX: 11, maxY: 11 });
    expect(polygonArea(grown)).toBeCloseTo(144 - 4, 6);
  });

  it("drops what shrinks to nothing", () => {
    expect(offsetPolygons([square(0, 0, 1)], -0.6)).toEqual([]);
  });

  it("rounds corners with round joins", () => {
    const grown = polygonArea(offsetPolygons([square(0, 0, 10)], 2, "round"));
    expect(grown).toBeGreaterThan(100 + 80 + Math.PI * 4 - 0.5);
    expect(grown).toBeLessThan(100 + 80 + Math.PI * 4);
  });
});

describe("line clipping", () => {
  it("keeps the parts of a line inside a shape", () => {
    const [inside] = clipLines([[{ x: -50, y: 0 }, { x: 50, y: 0 }]], [solid(circle({ x: 0, y: 0 }, 10, 180))]);
    expect(inside).toHaveLength(2);
    expect(Math.abs(inside![0]!.x - inside![1]!.x)).toBeCloseTo(20, 2);
  });

  it("cuts a line that crosses a hole into two", () => {
    const ring = clipPolygons([square(0, 0, 10)], [square(4, 0.5, 2)], "difference");
    expect(clipLines([[{ x: -5, y: 1 }, { x: 15, y: 1 }]], ring)).toHaveLength(2);
  });
});
