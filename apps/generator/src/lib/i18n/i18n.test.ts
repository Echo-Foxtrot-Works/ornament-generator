import { afterEach, describe, expect, it, vi } from "vitest";
import { currentLocale, detectLocale, pseudoMessage, PSEUDO_LOCALE, setLocale, supportedLocale, t, tm } from "#lib/i18n/i18n.ts";

afterEach(() => setLocale("en"));

describe("supportedLocale", () => {
  it.each([
    ["de", "de"], ["DE-at", "de"], ["pt", "pt-BR"], ["pt-PT", "pt-BR"], ["pt_BR", "pt-BR"],
    ["zh", "zh"], ["zh-CN", "zh"], ["zh-Hans-SG", "zh"], ["zh-TW", "zh-hant"], ["zh-HK", "zh-hant"], ["zh-Hant-TW", "zh-hant"],
    ["en-GB", "en"], [" fr ", "fr"],
  ])("reads %s as %s", (code, locale) => expect(supportedLocale(code)).toBe(locale));

  it.each(["ar", "xx", "", undefined, null])("has nothing for %s", (code) => expect(supportedLocale(code)).toBeUndefined());
});

describe("setLocale and t", () => {
  it("starts in English and fills placeholders", () => {
    expect(t("set.heading", { count: 18 })).toBe("Ornaments in this set: 18");
    expect(t("number.range", { min: 50, max: 150 })).toBe("Use 50 to 150.");
  });

  it("switches language, and reports the tag for <html lang>", async () => {
    expect(await setLocale("de-DE")).toBe("de");
    expect(currentLocale()).toBe("de");
    expect(t("params.reset")).not.toBe("Reset");
    expect(t("set.heading", { count: 9 })).toContain("9");
    expect(await setLocale("zh-TW")).toBe("zh-hant");
    expect(currentLocale()).toBe("zh-Hant");
  });

  it("keeps English for a language the platform does not have", async () => {
    expect(await setLocale("ar")).toBe("en");
    expect(t("params.reset")).toBe("Reset");
  });

  it("translates a module's strings by their English text, falling back to it", async () => {
    const module = { translations: { fr: { "Hole {number}": "Trou {number}" } } };
    await setLocale("fr");
    expect(tm(module, "Hole {number}", { number: 7 })).toBe("Trou 7");
    expect(tm(module, "Not in the table")).toBe("Not in the table");
    expect(tm({}, "Hole {number}", { number: 7 })).toBe("Hole 7");
  });
});

describe("a language file that does not arrive", () => {
  it("leaves the studio in English instead of failing", async () => {
    // What a visitor gets when the file 404s mid-deploy or the connection drops: the import rejects.
    vi.resetModules();
    vi.doMock("#lib/i18n/messages/de.json", () => {
      throw new Error("Failed to fetch dynamically imported module");
    });
    const fresh = await import("#lib/i18n/i18n.ts");
    expect(await fresh.setLocale("de")).toBe("en");
    expect(fresh.currentLocale()).toBe("en");
    expect(fresh.t("params.reset")).toBe("Reset");
    // Another language still loads afterwards.
    expect(await fresh.setLocale("fr")).toBe("fr");
    expect(fresh.t("params.reset")).not.toBe("Reset");
    vi.doUnmock("#lib/i18n/messages/de.json");
    vi.resetModules();
  });
});

describe("detectLocale", () => {
  const sdk = (getLocale: () => Promise<string>) => ({ atomm: { app: { getLocale } }, location: { search: "" }, setTimeout, clearTimeout });

  it("asks the platform, and does not wait forever for an answer that never comes", async () => {
    vi.stubGlobal("navigator", { language: "fr-FR" });
    vi.stubGlobal("window", sdk(() => Promise.resolve("ja")));
    expect(await detectLocale(true, 200)).toBe("ja");
    vi.stubGlobal("window", sdk(() => new Promise(() => undefined)));
    expect(await detectLocale(true, 200)).toBe("fr-FR");
    vi.stubGlobal("window", sdk(() => Promise.reject(new Error("host not ready"))));
    expect(await detectLocale(true, 200)).toBe("fr-FR");
    vi.unstubAllGlobals();
  });

  it("outside the platform takes ?locale= from the address, then the browser", async () => {
    vi.stubGlobal("navigator", { language: "de" });
    vi.stubGlobal("window", { location: { search: "?locale=ko" }, setTimeout });
    expect(await detectLocale(false)).toBe("ko");
    vi.stubGlobal("window", { location: { search: "" }, setTimeout });
    expect(await detectLocale(false)).toBe("de");
    vi.unstubAllGlobals();
  });
});

describe("the pseudo-locale", () => {
  it("marks every message and leaves placeholders working", async () => {
    expect(pseudoMessage("Sent {item} to Studio.")).toBe("⟦Šéñţ {item} ţö Šţûđîö.⟧");
    expect(await setLocale(PSEUDO_LOCALE)).toBe(PSEUDO_LOCALE);
    expect(t("export.sent", { item: "Hole 7" })).toBe("⟦Šéñţ Hole 7 ţö Šţûđîö.⟧");
    expect(tm({}, "Hole {number}", { number: 7 })).toBe("⟦Ĥöļé 7⟧");
  });
});
