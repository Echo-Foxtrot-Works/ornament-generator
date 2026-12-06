import { formatMessage, PLATFORM_LOCALES, translateModule, type MessageValues, type OrnamentModule, type PlatformLocale } from "@ornaments/core";
import en from "#lib/i18n/messages/en.json";

export type MessageKey = keyof typeof en;
type Catalog = Record<string, string>;

/**
 * A locale for testing only: every message is accented and bracketed
 * (⟦Ŵîđţĥ⟧), so any plain English left on screen is copy that never went
 * through `t()`. Atomm never returns it; open the studio with ?locale=qps-ploc.
 */
export const PSEUDO_LOCALE = "qps-ploc";

// Each language is its own file, fetched only when it is the one in use.
const catalogs = import.meta.glob<Catalog>(["./messages/*.json", "!./messages/en.json"], { import: "default" });

// Set once, before the studio renders (the platform reloads the page when the
// language changes), so nothing here needs to be reactive.
let locale: PlatformLocale = "en";
let catalog: Catalog = en;
let pseudo = false;

/** The supported locale a code names, matched loosely: "pt" and "zh-TW" map to the regional forms the platform uses. */
export function supportedLocale(code: string | null | undefined): PlatformLocale | undefined {
  if (!code) return undefined;
  const lower = code.trim().toLowerCase().replace("_", "-");
  const exact = PLATFORM_LOCALES.find((candidate) => candidate.toLowerCase() === lower);
  if (exact) return exact;
  if (lower === "zh-tw" || lower === "zh-hk" || lower === "zh-mo" || lower.startsWith("zh-hant")) return "zh-hant";
  if (lower.startsWith("zh")) return "zh";
  if (lower === "pt" || lower.startsWith("pt-")) return "pt-BR";
  const base = lower.split("-")[0];
  return PLATFORM_LOCALES.find((candidate) => candidate === base);
}

const ACCENTS: Record<string, string> = { a: "à", c: "ç", d: "đ", e: "é", g: "ĝ", h: "ĥ", i: "î", l: "ļ", n: "ñ", o: "ö", r: "ŕ", s: "š", t: "ţ", u: "û", w: "ŵ", y: "ý", A: "À", C: "Ç", D: "Đ", E: "É", G: "Ĝ", H: "Ĥ", I: "Î", L: "Ļ", N: "Ñ", O: "Ö", R: "Ŕ", S: "Š", T: "Ţ", U: "Û", W: "Ŵ", Y: "Ý" };

/** Accents the letters outside `{placeholders}` and brackets the result. */
export function pseudoMessage(message: string): string {
  return `⟦${message.replace(/\{\w+\}|[A-Za-z]/g, (part) => (part.length > 1 ? part : (ACCENTS[part] ?? part)))}⟧`;
}

/** Switches the studio's copy. An unsupported code keeps English. Resolves to the locale now in use. */
export async function setLocale(code: string | null | undefined): Promise<string> {
  pseudo = code === PSEUDO_LOCALE;
  locale = supportedLocale(code) ?? "en";
  const load = catalogs[`./messages/${locale}.json`];
  try {
    // A key a translation lacks keeps its English text; the catalogue test fails the build first.
    catalog = load ? { ...en, ...(await load()) } : en;
  } catch {
    // The language file did not arrive (offline, or a deploy replaced it mid-visit). English beats a blank page.
    locale = "en";
    catalog = en;
  }
  return pseudo ? PSEUDO_LOCALE : locale;
}

/** The locale as a BCP 47 tag, for `<html lang>`. */
export function currentLocale(): string {
  return locale === "zh-hant" ? "zh-Hant" : locale === "zh" ? "zh-Hans" : locale;
}

/** The studio's own message for `key`, with `{placeholders}` filled in. */
export function t(key: MessageKey, values?: MessageValues): string {
  const message = catalog[key] ?? en[key];
  return formatMessage(pseudo ? pseudoMessage(message) : message, values);
}

/** A module's string (written in English in the module) in the current language. */
export function tm(module: Pick<OrnamentModule, "translations">, source: string, values?: MessageValues): string {
  return pseudo ? formatMessage(pseudoMessage(source), values) : translateModule(module, locale, source, values);
}

/**
 * The language to open in. On the platform, the platform's; elsewhere a
 * `?locale=` in the address, then the browser's. The SDK loads asynchronously
 * and may never answer outside the platform, so it is given a moment and then
 * the browser's language is used.
 */
export async function detectLocale(onPlatform: boolean, wait = 2_000): Promise<string | null | undefined> {
  const asked = new URLSearchParams(window.location.search).get("locale");
  if (asked && !onPlatform) return asked;
  if (onPlatform) {
    const deadline = Date.now() + wait;
    while (Date.now() < deadline) {
      const app = window.atomm?.app;
      if (app) {
        try {
          // The SDK can exist before its host answers; a call that never settles must not hold the page up.
          const answer = await Promise.race([app.getLocale(), new Promise<undefined>((resolve) => window.setTimeout(resolve, Math.max(0, deadline - Date.now())))]);
          if (answer) return answer;
        } catch {
          // Fall through to the browser's language.
        }
        break;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
  }
  return navigator.language;
}
