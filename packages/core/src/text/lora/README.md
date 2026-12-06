# Lora glyph data

`lora.json` is the typeface [Lora](https://github.com/cyrealtype/Lora-Cyrillic) reduced to what core needs to draw captions as outlines: for each character an advance width and a path, in font units (1000 to the em, y up, baseline at 0), plus a few kerning pairs. It covers Basic Latin, Latin-1, Latin Extended-A and common typographic marks: 327 characters.

Lora is licensed under the SIL Open Font License 1.1 (`OFL.txt`, which must stay beside the data).

The file was produced by TopoStack's `scripts/build/build-font-glyphs.mjs` from `Lora[wght].ttf` at its default weight, and copied here unchanged. This repository has no script to regenerate it; to change the character set or the typeface, run that script there and copy the result.
