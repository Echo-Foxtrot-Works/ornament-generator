// A type-level test: nothing here runs. `npm run typecheck` compiles this
// file, and it fails to compile if the contract stops accepting what it
// should or starts accepting what it should not. Each `@ts-expect-error` is an
// assertion that the line below it is an error.
import type { DesignText, OrnamentModule, ParamField, ParamSchema, ParamValues } from "./contract.ts";
import { defaultParams, paramFields, parseParams } from "./params.ts";
import { translateModule } from "./translate.ts";

/** Parameters declared the way most people write an object type. An interface has no index signature. */
interface DeclaredParams {
  size: number;
  label: string;
  style: "plain" | "fancy";
  border: boolean;
}

/** The same as a type alias, which always worked. */
type AliasedParams = { size: number; label: string; style: "plain" | "fancy"; border: boolean };

const schema: ParamSchema<DeclaredParams> = {
  size: { kind: "number", label: "Size", min: 10, max: 50, step: 1, default: 20 },
  label: { kind: "text", label: "Label", maxLength: 5, default: "Hi" },
  style: { kind: "select", label: "Style", options: [{ value: "plain", label: "Plain" }, { value: "fancy", label: "Fancy" }], default: "plain" },
  border: { kind: "boolean", label: "Border", default: true },
};

// Both spellings make a module, and the helpers take either.
export const declared: OrnamentModule<DeclaredParams, null> = {
  id: "declared",
  name: "Declared",
  params: schema,
  resolveKeys: ["size"],
  resolve: () => Promise.resolve(null),
  items: () => [],
  compose: (_data, _item, params) => ({ regions: [], engravings: [], texts: [{ id: "t", layer: "frame", role: "title", text: params.label }] }),
};
export const aliased: OrnamentModule<AliasedParams, null> = { ...declared, id: "aliased" };
export const untyped: OrnamentModule = declared as unknown as OrnamentModule;
export const values: DeclaredParams = parseParams(schema, {});
export const size: number = defaultParams(declared.params).size;
export const name: string = translateModule(declared, "de", declared.name);

// The type-erased module a registry holds, as the studio uses it: values come back as plain `ParamValues`.
export const erasedDefaults: ParamValues = defaultParams(untyped.params);
export const erasedParsed: ParamValues = parseParams(untyped.params, { size: 1 });
export const erasedFields: [string, ParamField][] = paramFields(untyped.params);
export const erasedName: string = translateModule(untyped, "de", untyped.name);

// The schema is still checked field by field against the parameter's type.
export const wrongKind: ParamSchema<DeclaredParams> = {
  ...schema,
  // @ts-expect-error a number parameter cannot be declared as a text field
  size: { kind: "text", label: "Size", maxLength: 5, default: "20" },
};
export const wrongOption: ParamSchema<DeclaredParams> = {
  ...schema,
  // @ts-expect-error "gothic" is not one of the parameter's values
  style: { kind: "select", label: "Style", options: [{ value: "gothic", label: "Gothic" }], default: "plain" },
};
// @ts-expect-error a schema must have a field for every parameter
export const incomplete: ParamSchema<DeclaredParams> = { size: schema.size };

// A parameter is a number, a boolean or a string, in an interface as in an alias.
interface NestedParams {
  size: number;
  origin: { x: number; y: number };
}
// @ts-expect-error an object is not a parameter value
export type Nested = OrnamentModule<NestedParams>;

// Captions go on a plate: the back, the frame, or on the accent layer the top plate of a contour.
export const onBack: DesignText = { id: "t", layer: "back", role: "title", text: "Pine" };
export const onTop: DesignText = { id: "t", layer: "accent", role: "title", text: "Pine", at: { x: 0, y: 0, sizeMm: 4 } };
// @ts-expect-error there is no such layer
export const onNothing: DesignText = { id: "t", layer: "top", role: "title", text: "Pine" };
