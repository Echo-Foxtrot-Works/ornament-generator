import type { ParamValue, ParamValues } from "../module/contract.ts";

/**
 * The bodies core draws. `arch` is a tablet with a round top and a flat foot,
 * taller than it is wide. New values go at the end; a saved project names its shape.
 */
export const FRAME_SHAPES = ["disc", "bauble", "hexagon", "shield", "arch"] as const;
export type FrameShape = (typeof FRAME_SHAPES)[number];
/** The shapes about as wide as they are tall. */
export const CLASSIC_SHAPES: readonly Exclude<FrameShape, "arch">[] = FRAME_SHAPES.filter((shape) => shape !== "arch");

export interface FrameConfigV1 {
  shape: FrameShape;
  /** Overall width of the ornament body, without the hanger. For an arch, its height: it is the taller way. */
  sizeMm: number;
  /** Sheet thickness, the same for all three layers. */
  thicknessMm: number;
  /** Width of the laser's cut; outlines are compensated by half of it. */
  kerfMm: number;
}

/**
 * Everything needed to regenerate a project. It is versioned: an incompatible
 * change gets a new version and a migration here, never a silent reinterpretation.
 * `params` is kept as saved; the module's schema validates it (see `parseParams`).
 */
export interface ProjectConfigV1 {
  version: 1;
  moduleId: string;
  frame: FrameConfigV1;
  params: ParamValues;
  /** The box the set is kept in. Absent in projects saved before there was one, which is read as the default. */
  box?: BoxConfigV1;
}

export interface BoxConfigV1 {
  /** Whether a box is cut with the set. */
  include: boolean;
}

export const DEFAULT_BOX: BoxConfigV1 = { include: true };

export const FRAME_LIMITS = {
  sizeMm: { min: 50, max: 150, default: 90 },
  thicknessMm: { min: 1, max: 6, default: 3 },
  kerfMm: { min: 0, max: 1, default: 0.15 },
} as const;

export const DEFAULT_FRAME: FrameConfigV1 = {
  shape: "disc",
  sizeMm: FRAME_LIMITS.sizeMm.default,
  thicknessMm: FRAME_LIMITS.thicknessMm.default,
  kerfMm: FRAME_LIMITS.kerfMm.default,
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * A measurement within its limits. A number written as text ("90", as a
 * hand-edited file or a query string carries it) is read as that number;
 * anything else falls back to the default.
 */
function limited(raw: unknown, limit: { min: number; max: number; default: number }): number {
  const value = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  return typeof value === "number" && Number.isFinite(value) ? Math.min(limit.max, Math.max(limit.min, value)) : limit.default;
}

function parseFrame(raw: unknown): FrameConfigV1 {
  const source = record(raw);
  return {
    shape: FRAME_SHAPES.find((shape) => shape === source.shape) ?? DEFAULT_FRAME.shape,
    sizeMm: limited(source.sizeMm, FRAME_LIMITS.sizeMm),
    thicknessMm: limited(source.thicknessMm, FRAME_LIMITS.thicknessMm),
    kerfMm: limited(source.kerfMm, FRAME_LIMITS.kerfMm),
  };
}

function isParamValue(value: unknown): value is ParamValue {
  return typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));
}

export function createProjectConfig(moduleId: string, params: ParamValues = {}): ProjectConfigV1 {
  return { version: 1, moduleId, frame: { ...DEFAULT_FRAME }, params: { ...params } };
}

/** Reads a saved or shared project. Throws on a version or shape it cannot interpret. */
export function parseProjectConfig(raw: unknown): ProjectConfigV1 {
  const source = record(raw);
  if (source.version !== 1) throw new Error(`Unsupported project version: ${String(source.version)}.`);
  if (typeof source.moduleId !== "string" || !source.moduleId) throw new Error("Project has no moduleId.");
  return {
    version: 1,
    moduleId: source.moduleId,
    frame: parseFrame(source.frame),
    params: Object.fromEntries(Object.entries(record(source.params)).filter((entry): entry is [string, ParamValue] => isParamValue(entry[1]))),
    ...(typeof record(source.box).include === "boolean" ? { box: { include: record(source.box).include as boolean } } : {}),
  };
}
