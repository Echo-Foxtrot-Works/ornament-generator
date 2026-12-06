import { describe, expect, it } from "vitest";
import { escapeXml, formatNumber, pathData, safeName } from "./svg-primitives.ts";

describe("svg primitives", () => {
  it("formats millimetres to a micron without noise", () => {
    expect(formatNumber(12.34567)).toBe("12.346");
    expect(formatNumber(3)).toBe("3");
    expect(formatNumber(-0.0001)).toBe("0");
  });

  it("writes open and closed paths", () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 0.5 }, { x: 10, y: 10 }];
    expect(pathData(points)).toBe("M0 0 L10 0.5 L10 10");
    expect(pathData(points, true)).toBe("M0 0 L10 0.5 L10 10 Z");
  });

  it("escapes text and makes safe names", () => {
    expect(escapeXml(`Pine & "Oak" <18>`)).toBe("Pine &amp; &quot;Oak&quot; &lt;18&gt;");
    expect(safeName("St Andrews – Old Course")).toBe("st-andrews-old-course");
    expect(safeName("Château d'Évian")).toBe("chateau-d-evian");
    expect(safeName("???")).toBe("ornament");
  });
});
