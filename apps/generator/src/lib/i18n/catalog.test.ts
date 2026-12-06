import { describe, expect, it } from "vitest";
import { PLATFORM_LOCALES } from "@ornaments/core";
import en from "#lib/i18n/messages/en.json";

const files = import.meta.glob<Record<string, string>>("./messages/*.json", { eager: true, import: "default" });
const catalogs = Object.fromEntries(Object.entries(files).map(([path, catalog]) => [path.slice("./messages/".length, -".json".length), catalog]));
const translated = PLATFORM_LOCALES.filter((locale) => locale !== "en");
const placeholders = (message: string) => (message.match(/\{\w+\}/g) ?? []).sort().join(" ");
// Languages not written in Latin letters: nearly every string should contain their script.
const OTHER_SCRIPTS: Record<string, RegExp> = { zh: /\p{Script=Han}/u, "zh-hant": /\p{Script=Han}/u, ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u, ko: /\p{Script=Hangul}/u, ru: /\p{Script=Cyrillic}/u, uk: /\p{Script=Cyrillic}/u, th: /\p{Script=Thai}/u };

// Atomm's review switches through all 18 languages and rejects a generator
// that shows another language's copy in any of them.
describe("message catalogues", () => {
  it("has one catalogue for each platform language and no others", () => {
    expect(Object.keys(catalogs).sort()).toEqual([...PLATFORM_LOCALES].sort());
  });

  it.each(translated)("%s has every message, in the same order, with the same placeholders", (locale) => {
    const catalog = catalogs[locale]!;
    expect(Object.keys(catalog)).toEqual(Object.keys(en));
    for (const [key, message] of Object.entries(en)) {
      expect(catalog[key]?.trim(), `${locale} ${key}`).toBeTruthy();
      expect(placeholders(catalog[key]!), `${locale} ${key}`).toBe(placeholders(message));
    }
  });

  it.each(translated)("%s is translated, not English left in place", (locale) => {
    const catalog = catalogs[locale]!;
    // Product names and units may match; a sentence may not.
    const sentences = Object.entries(en).filter(([, message]) => /[a-z]{4}/.test(message));
    const untouched = sentences.filter(([key, message]) => catalog[key] === message).map(([key]) => key);
    expect(untouched.length, `${locale} still English: ${untouched.join(", ")}`).toBeLessThanOrEqual(Math.floor(sentences.length * 0.08));
    const script = OTHER_SCRIPTS[locale];
    if (script) {
      const latinOnly = sentences.filter(([key]) => !script.test(catalog[key]!)).map(([key]) => key);
      expect(latinOnly.length, `${locale} not in its script: ${latinOnly.join(", ")}`).toBeLessThanOrEqual(3);
    }
  });
});
