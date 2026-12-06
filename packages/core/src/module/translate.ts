import type { OrnamentModule, ParamValues } from "./contract.ts";

/**
 * The languages Atomm runs a generator in, in the order `atomm.app.getLocale()`
 * documents them. Inside the platform every string must exist in each one.
 */
export const PLATFORM_LOCALES = ["zh", "en", "zh-hant", "de", "es", "fr", "it", "ja", "ko", "ru", "uk", "sl", "th", "pl", "cs", "id", "vi", "pt-BR"] as const;
export type PlatformLocale = (typeof PLATFORM_LOCALES)[number];

export type MessageValues = Readonly<Record<string, string | number>>;

/** Fills `{name}` placeholders. A placeholder with no value is left as written, so a mistake shows instead of vanishing. */
export function formatMessage(template: string, values: MessageValues = {}): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
}

/**
 * A module's own string in `locale`. Modules write their strings in English
 * and carry translations keyed by that English text, so the English reads
 * naturally in the code and a missing translation falls back to it.
 */
export function translateModule<P extends ParamValues, D>(module: Pick<OrnamentModule<P, D>, "translations">, locale: string, source: string, values?: MessageValues): string {
  return formatMessage(module.translations?.[locale]?.[source] ?? source, values);
}
