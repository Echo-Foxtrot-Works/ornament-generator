import type { Point2D, Polygon } from "../types.ts";

// ---------------------------------------------------------------------------
// Parameters: a module declares its settings as data, and the studio builds
// the settings panel from that declaration. A module never ships UI.
// ---------------------------------------------------------------------------

export type ParamValue = number | boolean | string;
export type ParamValues = Record<string, ParamValue>;

/**
 * What a module's parameter type must be: every property a `ParamValue`. It is
 * written against the type's own keys instead of as `ParamValues`, because an
 * `interface` has no index signature and would be turned away by one, while a
 * `type` alias of the same shape would pass.
 */
export type ParamShape<P> = { [K in keyof P]: ParamValue };

export interface NumberField {
  kind: "number";
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: "mm" | "deg" | "%";
  default: number;
}

export interface BooleanField {
  kind: "boolean";
  label: string;
  default: boolean;
}

export interface TextField {
  kind: "text";
  label: string;
  maxLength: number;
  default: string;
}

export interface SelectField<V extends string = string> {
  kind: "select";
  label: string;
  options: readonly { value: V; label: string }[];
  default: V;
}

export interface LookupOption {
  value: string;
  label: string;
  /** A second line that tells similar results apart, e.g. a town. */
  detail?: string;
}

/**
 * A value picked from search results, such as a real golf course. The value
 * is the chosen option's `value`; an empty string means nothing is chosen.
 * `search` is the one function a schema carries: only the module knows how
 * to ask its data source, and it still reaches the network through `DataIO`.
 */
export interface LookupField {
  kind: "lookup";
  label: string;
  placeholder: string;
  /** Shown when nothing is chosen, e.g. "Invented course". */
  emptyLabel: string;
  /** The button that clears the choice, e.g. "Use an invented course". */
  clearLabel: string;
  /** A text parameter that receives the chosen option's label. */
  fills?: string;
  default: string;
  search(query: string, io: DataIO, signal?: CancelSignal): Promise<LookupOption[]>;
}

export type ParamField = NumberField | BooleanField | TextField | SelectField | LookupField;

// Tuples stop the conditional distributing over a union, so "9" | "18" maps to
// one select of both values. The last branch is the type-erased schema a
// registry holds, where a value's type is not known.
type FieldFor<V> = [V] extends [number] ? NumberField
  : [V] extends [boolean] ? BooleanField
  : [V] extends [string] ? (string extends V ? TextField | SelectField | LookupField : SelectField<V>)
  : ParamField;

/** One field per parameter, typed so a number parameter cannot be declared as a text field. */
export type ParamSchema<P> = { readonly [K in keyof P]: FieldFor<P[K]> };

// ---------------------------------------------------------------------------
// Design: what a module hands back. It says what goes on which layer and
// nothing about the frame, the hanger, kerf or SVG; core owns all of those.
// ---------------------------------------------------------------------------

/**
 * The three plates of a layered ornament, back to front:
 * - `back`: the solid plate everything is glued to; carries most engraving.
 * - `frame`: the ring with the hanger; artwork here is bridged to the ring.
 * - `accent`: small raised pieces glued on top.
 */
export type LayerRole = "back" | "frame" | "accent";

export interface DesignRegion {
  id: string;
  /** Shown in the parts list and used as the SVG group name. */
  name: string;
  /** The back plate is always solid, so regions live on the two layers above it. */
  layer: "frame" | "accent";
  polygons: Polygon[];
  /**
   * How a `frame`-layer region is held. Ignored on `accent`, where every piece is glued.
   * - `frame`: part of the frame plate. Core unions it with the ring, so it must
   *   reach the ring; an island that does not is dropped with a warning.
   * - `glue`: a loose inlay inside the window, glued to the back plate. Core cuts
   *   a matching pocket wherever it meets the frame plate.
   * Core engraves the outline of every loose piece on what lies below it.
   */
  attach: "frame" | "glue";
  /**
   * Palette key for the preview and for grouping pieces by sheet colour, e.g. "green".
   * A region with `attach: "frame"` takes the frame plate's material instead.
   * Where loose regions on one layer overlap, the later one in the list wins.
   */
  material: string;
}

export interface DesignEngraving {
  id: string;
  layer: LayerRole;
  /**
   * `line` is scored along the path. `fill` is raster-engraved inside closed
   * paths, and the paths of one engraving are read together by the even-odd
   * rule: a point is engraved when an odd number of them enclose it. A path
   * inside another is therefore a hole (an island in a lake stays bare),
   * whichever way either is wound. It also means that where two paths of one
   * engraving partly overlap, the overlap is left bare: put shapes that should
   * merge in separate engravings.
   */
  kind: "line" | "fill";
  paths: Point2D[][];
}

export interface DesignText {
  id: string;
  /** Captions go on a plate. Accents are small loose pieces with no fixed place for a line of text. */
  layer: "back" | "frame";
  /** Core decides where each role sits on the chosen frame shape. */
  role: "title" | "caption" | "badge";
  text: string;
}

export interface OrnamentDesign {
  regions: DesignRegion[];
  engravings: DesignEngraving[];
  texts: DesignText[];
}

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------

/** One ornament of a set: a single ornament has one item, a golf course has one per hole. */
export interface ItemRef {
  id: string;
  /** The item's name in English, e.g. "Hole 7". */
  label: string;
  /**
   * The same name as a translatable message: English text with `{placeholders}`
   * and their values, e.g. "Hole {number}". The studio looks the text up in the
   * module's `translations`.
   */
  message?: { text: string; values?: Readonly<Record<string, string | number>> };
}

/** What core tells a module about the space it is composing into. */
export interface FrameContext {
  /** The box the artwork may fill, centred on the origin. It bounds the window; the window does not fill it. */
  artwork: { widthMm: number; heightMm: number };
  /**
   * The opening inside the ring, in ornament space. On a disc it is a circle
   * and on a hexagon a hexagon, so the corners of `artwork` lie under the
   * ring: a module that needs something to show through, such as a green,
   * should check it against this.
   */
  window: Polygon[];
  /** Narrowest strip that survives cutting; thinner features should be merged or engraved. */
  minFeatureMm: number;
}

/** Structurally satisfied by AbortSignal, without pulling DOM types into core. */
export interface CancelSignal {
  readonly aborted: boolean;
}

/** The only way a module reaches the network. The app supplies it; tests supply fixtures. */
export interface DataIO {
  /** `path` is relative to the app's data API. Rejects on a non-2xx response. */
  fetchJson(path: string, signal?: CancelSignal): Promise<unknown>;
}

/**
 * An ornament type. `resolve` is the one asynchronous step and the only one
 * that may touch the network; `items` and `compose` are pure, so a parameter
 * change that needs no new data re-composes without waiting.
 */
export interface OrnamentModule<P extends ParamShape<P> = ParamValues, D = unknown> {
  /** Kebab-case, stable forever: saved projects refer to it. */
  readonly id: string;
  readonly name: string;
  readonly params: ParamSchema<P>;
  /**
   * The parameters `resolve` reads. A change to any other parameter re-composes
   * from the data already held, without resolving again. Omit to resolve on every change.
   */
  readonly resolveKeys?: readonly (keyof P & string)[];
  resolve(params: P, io: DataIO, signal?: CancelSignal): Promise<D>;
  items(data: D): ItemRef[];
  compose(data: D, item: ItemRef, params: P, frame: FrameContext): OrnamentDesign;
  /**
   * Every string this module shows a person, in other languages: locale, then
   * the English text as written in this module, to its translation. Covers
   * `name`, the schema's labels and options, item messages, the text of errors
   * `resolve` throws, region names and the attribution. Captions engraved on
   * the ornament are artwork, not interface, and are not translated.
   */
  readonly translations?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** A credit the data's licence requires, shown in the studio and shipped with every export. */
  attribution?(data: D): string | undefined;
}
