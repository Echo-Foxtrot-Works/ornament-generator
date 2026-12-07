import { describe, expect, it } from "vitest";
import { boxContents, boxLayout, planBox } from "../box/box.ts";
import { circle, solid } from "../geometry/shapes.ts";
import type { DesignRegion, OrnamentDesign } from "../module/contract.ts";
import { formatMessage } from "../module/translate.ts";
import { planOrnament } from "../ornament/stack.ts";
import { DEFAULT_FRAME } from "../project/config.ts";
import { assemblyGuide, type GuideKey, type GuideOptions } from "./guide.ts";
import { exportPackage } from "./package.ts";
import { materialSheets, type SetEntry } from "./sheets.ts";

const region = (id: string, name: string, attach: DesignRegion["attach"], material: string, polygons = [solid(circle({ x: 0, y: 5 }, 8))]): DesignRegion => ({ id, name, layer: "frame", attach, material, polygons });
const design = (): OrnamentDesign => ({
  regions: [region("hole", "Fairway", "glue", "frame", [solid(circle({ x: 0, y: 0 }, 20))]), region("green", "Green & <tee>", "paint", "green")],
  engravings: [{ id: "trees", layer: "back", kind: "line", paths: [[{ x: -30, y: -30 }, { x: -25, y: -25 }]] }],
  texts: [],
});
const entries: SetEntry[] = ["Hole 1", "Hole 2"].map((label, index) => ({ item: { id: `hole-${index + 1}`, label }, plan: planOrnament(design(), DEFAULT_FRAME) }));
const options = { kerfMm: 0.15, sheetWidthMm: 300, sheetHeightMm: 200 };

// Every sentence comes back as its own key, so a test can see which were used and with what.
const asked: string[] = [];
const guide: GuideOptions = {
  lang: "de",
  text: (key: GuideKey, values) => {
    asked.push(key);
    return formatMessage(`[${key}${Object.keys(values ?? {}).map((name) => ` {${name}}`).join("")}]`, values);
  },
  colours: { materials: { back: "#111111", frame: "#222222", green: "#00aa00" }, engraveOnDark: "#eeeeee", engrave: "#333333", dark: ["back"], fallback: "#999999" },
  thicknessMm: 3,
  itemLabel: (item) => `<${item.label}>`,
  pieceName: (piece, boxed) => (boxed ? "Schachtel" : `~${piece.name}`),
  paintName: (name) => `~${name}`,
};
const page = (box = false) => {
  const layout = boxLayout(boxContents(entries.map((entry) => entry.plan), 3), 3);
  const plan = box ? planBox(layout, 3, { title: "Pine" }) : undefined;
  const sheets = materialSheets([...entries, ...(plan ? [{ item: { id: "box", label: "Box" }, plan, separate: true }] : [])], options);
  return assemblyGuide({ title: "Pine & Hollow", entries, sheets, sheetWidthMm: 300, sheetHeightMm: 200, box: plan, attribution: "Map data © <someone>" }, guide);
};

describe("assemblyGuide", () => {
  it("is one page that asks for nothing from anywhere", () => {
    const html = page(true);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<html lang="de">');
    expect(html).not.toMatch(/<script|<link|<img|https?:\/\/|url\(|@import|<text|font-family/);
  });

  it("says nothing of its own: every word is the caller's, and what the caller gives is escaped", () => {
    const html = page();
    expect(html).toContain("<title>Pine &amp; Hollow: [heading]</title>");
    expect(html).toContain("&lt;Hole 2&gt;");
    expect(html).toContain("~Green &amp; &lt;tee&gt;");
    expect(html).toContain("Map data © &lt;someone&gt;");
    // The words between the tags, with the caller's own taken out: file names, numbers and units are all that is left.
    const words = html.replace(/<style>.*?<\/style>/s, "").replace(/<defs>.*?<\/defs>/s, "").replace(/<[^>]+>/g, " ").replace(/\[[^\]]*\]|~[\w &;]+|&lt;Hole \d&gt;|Pine &amp; Hollow|Map data © &lt;someone&gt;/g, " ");
    expect(words.match(/[A-Za-z]{2,}/g)?.filter((word) => !/^(sheets|svg|mm|frame|back)$/.test(word)) ?? []).toEqual([]);
  });

  it("lists each colour of material once, with its files and what is on them", () => {
    const html = page();
    const rows = [...html.matchAll(/<tr><td>(.*?)<\/td><td class="files">(.*?)<\/td><td class="count">(\d+)<\/td><\/tr>/g)];
    expect(rows.map((row) => row[1]!.replace(/<[^>]+>/g, ""))).toEqual(["~Back plate", "~Frame, ~Fairway"]);
    expect(rows[0]![1]).toContain("background:#111111");
    expect(rows.map((row) => Number(row[3]))).toEqual([2, 4]);
    expect(rows[0]![2]).toContain("<code>sheets/back-1.svg</code>");
  });

  it("shows what is coloured by hand once, however many ornaments have it", () => {
    const key = /<ul class="key">(.*?)<\/ul>/.exec(page())![1]!;
    expect(key.match(/<li>/g)).toHaveLength(1);
    expect(key).toContain("background:#00aa00");
  });

  it("builds one ornament a piece at a time, each piece written once", () => {
    const html = page();
    const steps = /<ol class="steps">(.*?)<\/ol>/s.exec(html)![1]!.split("<li>").slice(1);
    // Back plate, frame, the hole piece, and the finished ornament.
    expect(steps).toHaveLength(4);
    expect(steps.map((step) => /\[(step\w+)\]/.exec(step)?.[1])).toEqual(["stepBase", "stepPlate", "stepLoose", "stepColour"]);
    expect(steps[2]).toContain("<strong>~Fairway.</strong>");
    // Each step shows what is already there, faint, and adds one piece.
    expect(steps.slice(0, 3).map((step) => (/<g class="ghost">(.*?)<\/g>/.exec(step)![1]!.match(/<use/g) ?? []).length)).toEqual([0, 1, 2]);
    // Three pieces for each of two ornaments, and nothing drawn twice.
    expect(html.match(/<g id="o\d+p\d+">/g)).toHaveLength(6);
    expect(html.match(/<svg class="pic" viewBox/g)!.length).toBeGreaterThanOrEqual(6);
  });

  it("describes the box only when there is one", () => {
    expect(page()).not.toContain("[boxHeading]");
    asked.length = 0;
    const html = page(true);
    expect(html).toContain("[boxFacts");
    expect(asked).toEqual(expect.arrayContaining(["boxWalls", "boxRim", "boxLid"]));
    expect(html).toContain("Schachtel");
  });
});

describe("exportPackage", () => {
  it("adds the guide when it is told how to write one, and says so in the README", () => {
    const without = exportPackage(entries, { ...options, title: "Pine" });
    expect(without.map((file) => file.path)).not.toContain("GUIDE.html");
    expect(without[0]!.text).not.toContain("GUIDE.html");
    const withGuide = exportPackage(entries, { ...options, title: "Pine", guide });
    expect(withGuide.map((file) => file.path).slice(0, 2)).toEqual(["README.txt", "GUIDE.html"]);
    expect(withGuide[0]!.text).toContain("GUIDE.html");
  });
});

