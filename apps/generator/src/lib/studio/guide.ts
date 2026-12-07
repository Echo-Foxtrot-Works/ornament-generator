import type { GuideKey, GuideOptions, ItemRef, OrnamentModule, PlanPiece } from "@ornaments/core";
import { currentLocale, t, tm, type MessageKey } from "#lib/i18n/i18n.ts";
import { FALLBACK_COLOUR, type Palette } from "#lib/studio/palette.ts";

/** The plates core names itself, by the id it gives each, and the studio's word for it. */
const PLATES: Record<string, MessageKey> = { back: "piece.back", frame: "piece.frame", top: "piece.top", rim: "piece.rim" };

/**
 * How the download's illustrated guide is written here: in the studio's
 * language, with the module's words for its pieces, in the colours of the
 * preview on screen. Core draws the page and has no words of its own.
 */
export function guideOptions(module: Pick<OrnamentModule, "translations">, palette: Palette, thicknessMm: number): GuideOptions {
  // A region cut into several pieces numbers them: "Fairway 2". The guide names kinds of piece, so the number is dropped
  // and the word, which is the module's, is all that is left to translate.
  const named = (name: string) => tm(module, name.replace(/ \d+$/, ""));
  return {
    lang: currentLocale(),
    // Every sentence of the guide is a studio message under "guide.": the type fails the build if one is missing.
    text: (key: GuideKey, values) => t(`guide.${key}`, values),
    colours: { materials: palette.materials, engraveOnDark: palette.engraveOnBack, engrave: palette.engrave, dark: ["back", "rough", "rim"], fallback: FALLBACK_COLOUR },
    thicknessMm,
    itemLabel: (item: ItemRef) => (item.message ? tm(module, item.message.text, item.message.values) : item.label),
    pieceName: (piece: PlanPiece, boxed: boolean) => (boxed ? t("box.name") : piece.kind === "plate" && PLATES[piece.id] ? t(PLATES[piece.id]!) : named(piece.name)),
    paintName: (name: string) => tm(module, name),
  };
}
