import type { NumberField, ParamField, ParamSchema, ParamShape, ParamValue } from "./contract.ts";

/** The schema as an ordered list, for building a settings panel. */
export function paramFields<P extends ParamShape<P>>(schema: ParamSchema<P>): [key: string, field: ParamField][] {
  return Object.entries(schema as Record<string, ParamField>);
}

/** How many decimals a number is written with: 0.25 has two. */
function decimals(value: number): number {
  const [mantissa = "", exponent = "0"] = String(value).split("e");
  return Math.max(0, (mantissa.split(".")[1]?.length ?? 0) - Number(exponent));
}

/**
 * A number inside the field's range and on its steps, which are counted from
 * `min` as a slider counts them. A saved project is not trusted to hold a
 * value the panel could have produced: an integer parameter must not come
 * back as 7.5.
 */
function snapped(field: NumberField, raw: number): number {
  const clamped = Math.min(field.max, Math.max(field.min, raw));
  if (!(field.step > 0)) return clamped;
  let steps = Math.round((clamped - field.min) / field.step);
  // `max` need not lie on a step; the last step below it is then the largest value there is.
  if (field.min + steps * field.step > field.max) steps -= 1;
  // Rounded to the digits the field is declared with, so 0.1 steps give 0.3 and not 0.30000000000000004.
  return Number((field.min + steps * field.step).toFixed(Math.min(20, Math.max(decimals(field.min), decimals(field.step)))));
}

function coerce(field: ParamField, raw: unknown): ParamValue {
  switch (field.kind) {
    case "number": {
      if (typeof raw !== "number" || !Number.isFinite(raw)) return field.default;
      return snapped(field, raw);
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
export function parseParams<P extends ParamShape<P>>(schema: ParamSchema<P>, raw: unknown): P {
  const source = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(paramFields(schema).map(([key, field]) => [key, coerce(field, source[key])])) as P;
}

export function defaultParams<P extends ParamShape<P>>(schema: ParamSchema<P>): P {
  return parseParams(schema, undefined);
}
