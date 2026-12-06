import type { ParamField, ParamSchema, ParamValue, ParamValues } from "./contract.ts";

/** The schema as an ordered list, for building a settings panel. */
export function paramFields<P extends ParamValues>(schema: ParamSchema<P>): [key: string, field: ParamField][] {
  return Object.entries(schema as Record<string, ParamField>);
}

function coerce(field: ParamField, raw: unknown): ParamValue {
  switch (field.kind) {
    case "number": {
      if (typeof raw !== "number" || !Number.isFinite(raw)) return field.default;
      return Math.min(field.max, Math.max(field.min, raw));
    }
    case "boolean":
      return typeof raw === "boolean" ? raw : field.default;
    case "text":
      return typeof raw === "string" ? raw.slice(0, field.maxLength) : field.default;
    case "lookup":
      return typeof raw === "string" ? raw.slice(0, 200) : field.default;
    case "select":
      return field.options.some((option) => option.value === raw) ? (raw as string) : field.default;
  }
}

/**
 * Values for every field of the schema. Anything missing or invalid in `raw`
 * falls back to the field's default, and unknown keys are dropped, so a saved
 * project keeps loading after a module adds or removes a parameter.
 */
export function parseParams<P extends ParamValues>(schema: ParamSchema<P>, raw: unknown): P {
  const source = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(paramFields(schema).map(([key, field]) => [key, coerce(field, source[key])])) as P;
}

export function defaultParams<P extends ParamValues>(schema: ParamSchema<P>): P {
  return parseParams(schema, undefined);
}
