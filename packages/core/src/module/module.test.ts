import { describe, expect, it } from "vitest";
import type { OrnamentModule, ParamSchema } from "./contract.ts";
import { defaultParams, paramFields, parseParams } from "./params.ts";
import { createModuleRegistry } from "./registry.ts";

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
