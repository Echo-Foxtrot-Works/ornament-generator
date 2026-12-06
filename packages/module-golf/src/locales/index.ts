import en from "./en.json";
import zh from "./zh.json";
import zh_hant from "./zh-hant.json";
import de from "./de.json";
import es from "./es.json";
import fr from "./fr.json";
import it from "./it.json";
import ja from "./ja.json";
import ko from "./ko.json";
import ru from "./ru.json";
import uk from "./uk.json";
import sl from "./sl.json";
import th from "./th.json";
import pl from "./pl.json";
import cs from "./cs.json";
import id from "./id.json";
import vi from "./vi.json";
import pt_br from "./pt-BR.json";

/**
 * Every string the golf module shows a person, as it is written in the code.
 * `en.json` maps each to itself and is the list translators work from; each
 * other file maps the same English text to its translation.
 */
export const GOLF_SOURCES: readonly string[] = Object.keys(en);

export const GOLF_TRANSLATIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = { "zh": zh, "zh-hant": zh_hant, "de": de, "es": es, "fr": fr, "it": it, "ja": ja, "ko": ko, "ru": ru, "uk": uk, "sl": sl, "th": th, "pl": pl, "cs": cs, "id": id, "vi": vi, "pt-BR": pt_br };
