import { describe, expect, it } from "vitest";
import { escapeXml, formatNumber, pathData, safeName, uniqueNames } from "./svg-primitives.ts";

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

  it("drops characters XML does not allow, which no escape can carry", () => {
    // A NUL, a vertical tab, an escape, half a surrogate pair and U+FFFF, around text that must survive.
    expect(escapeXml("Pine\u0000 Hol\u000Blow\u001B \uD83C&\uFFFF Oak")).toBe("Pine Hollow &amp; Oak");
    // Tab, line feed and carriage return are allowed, and so is a whole pair.
    expect(escapeXml("a\tb\nc\rd \u{1F3CC}")).toBe("a\tb\nc\rd \u{1F3CC}");
    expect(escapeXml("\uDFCC\uD83C")).toBe("");
  });

  it("hands out each name once", () => {
    const names = uniqueNames();
    expect(["sand", "sand", "sand-2", "sand", "water"].map(names)).toEqual(["sand", "sand-2", "sand-2-2", "sand-3", "water"]);
    // A second allocator starts afresh: the result depends only on the order of asking.
    expect(uniqueNames()("sand")).toBe("sand");
  });
});
