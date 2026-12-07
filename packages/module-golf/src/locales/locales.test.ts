import { describe, expect, it } from "vitest";
import { buildFrame, DEFAULT_FRAME, defaultParams, frameContext, paramFields, PLATFORM_LOCALES, translateModule } from "@ornaments/core";
import { BAD_COURSE_MESSAGE, GOLF_SOURCES, golfModule, HOLES_LEFT_OUT_MESSAGE, NO_HOLES_MESSAGE, NUMBERS_INFERRED_MESSAGE, OSM_ATTRIBUTION, proceduralCourse } from "../index.ts";

const translated = PLATFORM_LOCALES.filter((locale) => locale !== "en");
const placeholders = (message: string) => (message.match(/\{\w+\}/g) ?? []).sort().join(" ");

/** Every string the module can show a person, gathered from the module itself rather than listed by hand. */
function shownStrings(): string[] {
  const fields = paramFields(golfModule.params).flatMap(([, field]) => [
    field.label,
    ...(field.kind === "select" ? field.options.map((option) => option.label) : []),
    ...(field.kind === "lookup" ? [field.placeholder, field.emptyLabel, field.clearLabel] : []),
  ]);
  const course = proceduralCourse("Test", 18, 7);
  const values = defaultParams(golfModule.params);
  const frame = frameContext(buildFrame(DEFAULT_FRAME));
  const items = golfModule.items(course);
  const regions = items.flatMap((item) => golfModule.compose(course, item, values, frame).regions.map((region) => region.name));
  return [...new Set([golfModule.name, ...fields, ...items.map((item) => item.message!.text), ...regions, OSM_ATTRIBUTION, NO_HOLES_MESSAGE, BAD_COURSE_MESSAGE, HOLES_LEFT_OUT_MESSAGE, NUMBERS_INFERRED_MESSAGE])];
}

describe("golf module translations", () => {
  it("lists every string the module shows as a source", () => {
    expect(shownStrings().filter((text) => !GOLF_SOURCES.includes(text))).toEqual([]);
  });

  it("covers every platform language but English, which is the source", () => {
    expect(Object.keys(golfModule.translations!).sort()).toEqual([...translated].sort());
  });

  it.each(translated)("%s translates every source, keeping placeholders", (locale) => {
    const table = golfModule.translations![locale]!;
    expect(Object.keys(table)).toEqual([...GOLF_SOURCES]);
    for (const source of GOLF_SOURCES) {
      expect(table[source]?.trim(), `${locale}: ${source}`).toBeTruthy();
      expect(placeholders(table[source]!), `${locale}: ${source}`).toBe(placeholders(source));
    }
    // Golfers in many languages say "fairway", "bunker", "green" and "tee", so a
    // single word may match English. A phrase or sentence may not.
    const untouched = GOLF_SOURCES.filter((source) => source.split(" ").length >= 3 && table[source] === source);
    expect(untouched, `${locale} still English`).toEqual([]);
  });

  it("names a hole in the person's language", () => {
    const [first] = golfModule.items(proceduralCourse("Test", 9, 7));
    expect(translateModule(golfModule, "en", first!.message!.text, first!.message!.values)).toBe("Hole 1");
    expect(translateModule(golfModule, "xx", first!.message!.text, first!.message!.values)).toBe("Hole 1");
  });
});
