import { describe, expect, it } from "vitest";
import type { OrnamentModule, ParamSchema } from "./contract.ts";
import { defaultParams, paramFields, parseParams } from "./params.ts";
import { createModuleRegistry } from "./registry.ts";
import { formatMessage, translateModule } from "./translate.ts";

type FakeParams = { size: number; label: string; style: "plain" | "fancy"; border: boolean };

const schema: ParamSchema<FakeParams> = {
  size: { kind: "number", label: "Size", min: 10, max: 50, step: 1, unit: "mm", default: 20 },
  label: { kind: "text", label: "Label", maxLength: 5, default: "Hi" },
  style: { kind: "select", label: "Style", options: [{ value: "plain", label: "Plain" }, { value: "fancy", label: "Fancy" }], default: "plain" },
  border: { kind: "boolean", label: "Border", default: true },
};

function fakeModule(id: string): OrnamentModule<FakeParams, null> {
  return {
    id,
    name: id,
    params: schema,
    resolve: () => Promise.resolve(null),
    items: () => [{ id: "only", label: "Only" }],
    compose: () => ({ regions: [], engravings: [], texts: [] }),
  };
}

describe("params", () => {
  it("lists fields in declaration order", () => {
    expect(paramFields(schema).map(([key]) => key)).toEqual(["size", "label", "style", "border"]);
  });

  it("builds defaults from the schema", () => {
    expect(defaultParams(schema)).toEqual({ size: 20, label: "Hi", style: "plain", border: true });
  });

  it("clamps, truncates and falls back instead of trusting saved values", () => {
    expect(parseParams(schema, { size: 999, label: "Too long", style: "gothic", border: "yes", extra: 1 })).toEqual({ size: 50, label: "Too l", style: "plain", border: true });
    expect(parseParams(schema, { size: Number.NaN, style: "fancy", border: false })).toEqual({ size: 20, label: "Hi", style: "fancy", border: false });
  });
});

describe("number steps", () => {
  it("snaps a saved number to the field's steps, counted from its minimum", () => {
    // An integer parameter: a hand-edited or older project cannot make it 7.5.
    expect(parseParams(schema, { size: 17.4 }).size).toBe(17);
    expect(parseParams(schema, { size: 17.5 }).size).toBe(18);
    const fine: ParamSchema<{ gap: number; odd: number }> = {
      gap: { kind: "number", label: "Gap", min: 0, max: 1, step: 0.1, default: 0.2 },
      // Steps of 4 from 1: 1, 5, 9. The maximum, 10, is not one of them.
      odd: { kind: "number", label: "Odd", min: 1, max: 10, step: 4, default: 5 },
    };
    expect(parseParams(fine, { gap: 0.3000001, odd: 6 })).toEqual({ gap: 0.3, odd: 5 });
    expect(parseParams(fine, { gap: 0.96, odd: 10 })).toEqual({ gap: 1, odd: 9 });
    expect(parseParams(fine, { gap: -3, odd: 99 })).toEqual({ gap: 0, odd: 9 });
  });
});

describe("module strings", () => {
  const module = { translations: { de: { Size: "Größe", "Hole {number}": "Loch {number}" } } };

  it("translates by the English text and falls back to it", () => {
    expect(translateModule(module, "de", "Size")).toBe("Größe");
    expect(translateModule(module, "de", "Hole {number}", { number: 7 })).toBe("Loch 7");
    expect(translateModule(module, "de", "Border")).toBe("Border");
    expect(translateModule(module, "fr", "Size")).toBe("Size");
  });

  it("is not fooled by text or a locale that names something every object inherits", () => {
    for (const word of ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"]) {
      expect(translateModule(module, "de", word)).toBe(word);
      expect(translateModule(module, word, "Size")).toBe("Size");
      expect(translateModule({}, "de", word)).toBe(word);
      expect(formatMessage(`{${word}} of {name}`, { name: "Pine" })).toBe(`{${word}} of Pine`);
    }
    expect(formatMessage("{constructor}", { constructor: "Wren" })).toBe("Wren");
  });
});

describe("module registry", () => {
  it("finds modules by id and keeps registration order", () => {
    const registry = createModuleRegistry([fakeModule("golf"), fakeModule("pet-name")]);
    expect(registry.modules.map((module) => module.id)).toEqual(["golf", "pet-name"]);
    expect(registry.get("golf")?.id).toBe("golf");
    expect(registry.get("missing")).toBeUndefined();
    expect(() => registry.require("missing")).toThrow(/No ornament module "missing"/);
  });

  it("rejects duplicate and malformed ids", () => {
    expect(() => createModuleRegistry([fakeModule("golf"), fakeModule("golf")])).toThrow(/registered twice/);
    expect(() => createModuleRegistry([fakeModule("Golf Holes")])).toThrow(/kebab-case/);
  });
});
