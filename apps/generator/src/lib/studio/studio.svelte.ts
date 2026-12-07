import { boxContents, boxLayout, buildFrame, createProjectConfig, DEFAULT_BOX, DEFAULT_FRAME, defaultParams, exportPackage, frameContext, paramFields, planBox, planOrnament, safeName, type BoxConfigV1, type BoxPlan, type FrameConfigV1, type ItemRef, type LookupField, type LookupOption, type NestPlan, type OrnamentPlan, type PackageFile, type ParamValues, type SetEntry } from "@ornaments/core";
import { registry } from "#lib/modules.ts";
import { guideOptions } from "#lib/studio/guide.ts";
import { io } from "#lib/studio/io.ts";
import { PALETTES } from "#lib/studio/palette.ts";

/** A file name stem from a title. */
export const safeFileName = (title: string) => safeName(title);

export const SHEET_LIMITS = { min: 100, max: 1200 } as const;
const DEFAULT_SHEET: { widthMm: number; heightMm: number } = { widthMm: 300, heightMm: 200 };

/** How lengths are shown and typed. The studio holds millimetres, and exports are in millimetres, whichever is chosen. */
export type LengthUnit = "mm" | "in";

/** Everything the studio shows, derived from the settings. There is no Generate step: a change redraws. */
export class StudioState {
  // One module for now; this becomes a choice when a second ornament type ships.
  readonly module = registry.modules[0]!;
  params = $state<ParamValues>(defaultParams(this.module.params));
  frame = $state<FrameConfigV1>({ ...DEFAULT_FRAME });
  paletteId = $state(PALETTES[0]!.id);
  selectedId = $state<string>();
  /** The box the set is kept in: whether one is cut, and whether it is what the canvas shows in place of an ornament. */
  box = $state<BoxConfigV1>({ ...DEFAULT_BOX });
  private boxPicked = $state(false);
  /** The stock a full set is laid out on. */
  sheet = $state({ ...DEFAULT_SHEET });
  unit = $state<LengthUnit>("mm");
  /** Counts resets, so a field holding an entry it could not use drops it even when its value did not change. */
  revision = $state(0);

  /** What the module's `resolve` last returned. Raw: module data is never mutated, so it needs no deep tracking. */
  data = $state.raw<unknown>(undefined);
  /** True while `resolve` is out fetching. The last data stays on screen meanwhile. */
  loading = $state(false);
  /** Why the last load failed. It stays until another load starts, so it can be read and retried. */
  error = $state<string>();
  /** The `resolveInputs` that `data` was resolved from. */
  private dataInputs = $state<string>();
  /** The values of the module's data parameters that `data` was resolved from: where a cancelled or failed load goes back to. */
  private dataParams: ParamValues | undefined;
  /** What a lookup's choice replaced in the parameter it fills, until the load that choice starts has succeeded. */
  private replaced: ParamValues = {};
  /** The settings of the load that failed, for Retry. */
  private failed = $state.raw<ParamValues>();
  private request: AbortController | undefined;

  readonly palette = $derived(PALETTES.find((palette) => palette.id === this.paletteId) ?? PALETTES[0]!);
  readonly items = $derived(this.data === undefined ? [] : this.module.items(this.data));
  readonly selected = $derived(this.items.find((item) => item.id === this.selectedId) ?? this.items[0]);
  /** The selected item, planned. A module or the planner may throw for one item; that must cost one preview, not the page. */
  private readonly attempt = $derived.by(() => {
    if (!this.selected) return undefined;
    try {
      return { plan: this.planFor(this.selected) };
    } catch (error) {
      console.error(error);
      return { plan: undefined };
    }
  });
  readonly current = $derived(this.attempt?.plan);
  /** True when the canvas shows the box. Turning the box off goes back to the selected ornament. */
  readonly boxShown = $derived(this.box.include && this.boxPicked);
  /** True when there is a selected item and it could not be planned under the current settings. */
  readonly unplannable = $derived(this.attempt !== undefined && !this.attempt.plan);
  readonly attribution = $derived(this.data === undefined ? undefined : this.module.attribution?.(this.data));

  /**
   * The values of the parameters the module's data depends on, as one string.
   * Reading it in an effect makes the effect rerun for those parameters only.
   */
  readonly resolveInputs = $derived(JSON.stringify(this.resolveKeys.map((key) => this.params[key])));

  /**
   * The frame settings a plan depends on, as one string. Kerf is applied when
   * a file is written and thickness only shows in 3D, so neither is in it:
   * reading this rather than the frame keeps a kerf change from replanning a set.
   */
  readonly planFrame = $derived(JSON.stringify({ ...this.frame, kerfMm: 0, thicknessMm: 0 }));

  /**
   * Whether what is on screen is what the settings ask for. While a course is
   * loading, the previous course is still held under the new settings (its
   * captions already carry the new course's name), and exporting that would
   * hand someone the wrong course. A load that is cancelled or fails puts
   * those settings back, so this is true again as soon as the preview is.
   */
  readonly settled = $derived(this.data !== undefined && !this.loading && this.dataInputs === this.resolveInputs);
  /** Whether a failed load can be asked for again. */
  readonly canRetry = $derived(this.failed !== undefined);

  /** A name for the set: the module's first text setting, such as the course name. */
  readonly title = $derived.by(() => {
    const named = paramFields(this.module.params).find(([, field]) => field.kind === "text");
    const value = named ? this.params[named[0]] : undefined;
    return typeof value === "string" && value.trim() ? value.trim() : this.module.name;
  });

  /** The parameters the module's data depends on. */
  private get resolveKeys(): readonly string[] {
    return this.module.resolveKeys ?? Object.keys(this.params);
  }

  /** The parameters a lookup writes its choice's label into. */
  private get fillKeys(): string[] {
    return paramFields(this.module.params).flatMap(([, field]) => (field.kind === "lookup" && field.fills ? [field.fills] : []));
  }

  /** A lookup's choice: its value, and its label in the parameter the lookup fills. */
  choose(key: string, field: LookupField, option: LookupOption | undefined): void {
    const value = option?.value ?? "";
    if (option && field.fills) {
      // Remember what the label replaces, in case the load this starts is cancelled or fails.
      if (value !== this.params[key] && !Object.hasOwn(this.replaced, field.fills)) this.replaced[field.fills] = this.params[field.fills]!;
      this.params[field.fills] = option.label;
    }
    this.params[key] = value;
  }

  /** Shows one ornament of the set. */
  select(id: string): void {
    this.selectedId = id;
    this.boxPicked = false;
  }

  /** Shows the box in place of an ornament. */
  selectBox(): void {
    this.boxPicked = true;
  }

  /** Every setting back to how the studio opens. */
  reset(): void {
    this.error = undefined;
    this.failed = undefined;
    this.replaced = {};
    this.unit = "mm";
    this.revision += 1;
    this.params = defaultParams(this.module.params);
    this.frame = { ...DEFAULT_FRAME };
    this.sheet = { ...DEFAULT_SHEET };
    this.paletteId = PALETTES[0]!.id;
    this.selectedId = undefined;
    this.box = { ...DEFAULT_BOX };
    this.boxPicked = false;
  }

  /** The plan for one item under the current settings. Pure, so callers may run it for any item at any time. */
  planFor(item: ItemRef, params: ParamValues = $state.snapshot(this.params), frame: FrameConfigV1 = $state.snapshot(this.frame)): OrnamentPlan {
    return planOrnament(this.module.compose(this.data, item, params, frameContext(buildFrame(frame))), frame);
  }

  /**
   * Runs the module's one asynchronous step for the current settings, giving up
   * any run still out. Call it when `resolveInputs` changes.
   */
  resolve(): void {
    this.request?.abort();
    this.request = undefined;
    const inputs = this.resolveInputs;
    // The settings are the ones the data on screen came from: after a cancel
    // or a failure put them back, or a change was undone. Nothing to fetch,
    // and a failure's message stays up beside its Retry.
    if (this.data !== undefined && inputs === this.dataInputs) {
      this.loading = false;
      return;
    }
    const request = new AbortController();
    this.request = request;
    const params = $state.snapshot(this.params);
    const pick = (keys: readonly string[]): ParamValues => Object.fromEntries(keys.filter((key) => Object.hasOwn(params, key)).map((key) => [key, params[key]!]));
    this.loading = true;
    this.error = undefined;
    this.failed = undefined;
    // Through a promise, so a module that throws before it returns one fails the same way as one that rejects.
    new Promise((settle) => settle(this.module.resolve(params, io, request.signal))).then(
      (data) => {
        if (this.request !== request) return;
        this.request = undefined;
        this.data = data;
        this.dataInputs = inputs;
        this.dataParams = pick(this.resolveKeys);
        this.replaced = {};
        this.loading = false;
      },
      (error: unknown) => {
        if (this.request !== request) return;
        this.request = undefined;
        this.error = error instanceof Error ? error.message : String(error);
        this.failed = pick([...this.resolveKeys, ...this.fillKeys]);
        this.loading = false;
        this.revert();
      },
    );
  }

  /** Stops a load that is out and goes back to what is on screen. */
  cancel(): void {
    if (!this.loading) return;
    this.request?.abort();
    this.request = undefined;
    this.loading = false;
    this.revert();
  }

  /** Asks again for the load that failed. */
  retry(): void {
    const asked = this.failed;
    if (!asked) return;
    for (const key of this.fillKeys) {
      if (Object.hasOwn(asked, key) && asked[key] !== this.params[key] && !Object.hasOwn(this.replaced, key)) this.replaced[key] = this.params[key]!;
    }
    const before = this.resolveInputs;
    Object.assign(this.params, asked);
    // Putting the settings back makes whoever watches `resolveInputs` resolve.
    // With no data there was nothing to go back to, so they never left: ask here.
    if (this.resolveInputs === before) this.resolve();
  }

  /** Gives up a load without touching the settings: for when the studio closes. */
  dispose(): void {
    this.request?.abort();
    this.request = undefined;
  }

  /**
   * Puts the data's parameters, and what a lookup filled in, back to what the
   * data on screen was resolved from, so the preview and its captions describe
   * the same thing again. With no data yet there is nothing to go back to.
   */
  private revert(): void {
    if (this.data === undefined || !this.dataParams) return;
    Object.assign(this.params, this.replaced, this.dataParams);
    this.replaced = {};
  }

  /** Every ornament of the set, planned afresh under the current settings. */
  entries(): SetEntry[] {
    const params = $state.snapshot(this.params);
    const frame = $state.snapshot(this.frame);
    return this.items.map((item) => ({ item, plan: this.planFor(item, params, frame) }));
  }

  /**
   * A box for a planned set, with whatever the module draws on its lid. It is
   * sized from the plans themselves, since a piece may hang over an ornament's
   * edge. Undefined when no box is wanted or there is nothing to put in one.
   */
  planBox(entries: readonly SetEntry[]): BoxPlan | undefined {
    if (!this.box.include || !entries.length) return undefined;
    const thicknessMm = this.frame.thicknessMm;
    const layout = boxLayout(boxContents(entries.map((entry) => entry.plan), thicknessMm), thicknessMm);
    let artwork: ReturnType<NonNullable<typeof this.module.lid>> | undefined;
    try {
      artwork = this.module.lid?.(this.data, $state.snapshot(this.params), layout.art);
    } catch (error) {
      // A module that cannot draw its lid costs the picture, not the box.
      console.error(error);
    }
    return planBox(layout, thicknessMm, { title: this.title, ...(artwork ? { artwork } : {}) });
  }

  /** The files of a full-set download. */
  package(entries: readonly SetEntry[] = this.entries(), nestPlans: readonly NestPlan[] = []): PackageFile[] {
    const box = this.planBox(entries);
    return exportPackage(entries, {
      ...(box ? { box } : {}),
      nestPlans,
      guide: guideOptions(this.module, this.palette, this.frame.thicknessMm),
      title: this.title,
      kerfMm: this.frame.kerfMm,
      sheetWidthMm: this.sheet.widthMm,
      sheetHeightMm: this.sheet.heightMm,
      ...(this.attribution ? { attribution: this.attribution } : {}),
      project: { ...createProjectConfig(this.module.id, $state.snapshot(this.params)), frame: $state.snapshot(this.frame), box: $state.snapshot(this.box) },
    });
  }
}
