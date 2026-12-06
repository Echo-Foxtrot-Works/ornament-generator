import { buildFrame, createProjectConfig, DEFAULT_FRAME, defaultParams, exportPackage, frameContext, paramFields, planOrnament, safeName, type FrameConfigV1, type ItemRef, type OrnamentPlan, type PackageFile, type ParamValues, type SetEntry } from "@ornaments/core";
import { registry } from "#lib/modules.ts";
import { io } from "#lib/studio/io.ts";
import { PALETTES } from "#lib/studio/palette.ts";

/** A file name stem from a title. */
export const safeFileName = (title: string) => safeName(title);

export const SHEET_LIMITS = { min: 100, max: 1200 } as const;
const DEFAULT_SHEET: { widthMm: number; heightMm: number } = { widthMm: 300, heightMm: 200 };

/** Everything the studio shows, derived from the settings. There is no Generate step: a change redraws. */
export class StudioState {
  // One module for now; this becomes a choice when a second ornament type ships.
  readonly module = registry.modules[0]!;
  params = $state<ParamValues>(defaultParams(this.module.params));
  frame = $state<FrameConfigV1>({ ...DEFAULT_FRAME });
  paletteId = $state(PALETTES[0]!.id);
  selectedId = $state<string>();
  /** The stock a full set is laid out on. */
  sheet = $state({ ...DEFAULT_SHEET });

  /** What the module's `resolve` last returned. Raw: module data is never mutated, so it needs no deep tracking. */
  data = $state.raw<unknown>(undefined);
  /** True while `resolve` is out fetching. The last data stays on screen meanwhile. */
  loading = $state(false);
  error = $state<string>();
  /** The `resolveInputs` that `data` was resolved from. */
  private dataInputs = $state<string>();

  readonly palette = $derived(PALETTES.find((palette) => palette.id === this.paletteId) ?? PALETTES[0]!);
  readonly items = $derived(this.data === undefined ? [] : this.module.items(this.data));
  readonly selected = $derived(this.items.find((item) => item.id === this.selectedId) ?? this.items[0]);
  readonly current = $derived(this.selected ? this.planFor(this.selected) : undefined);
  readonly attribution = $derived(this.data === undefined ? undefined : this.module.attribution?.(this.data));

  /**
   * The values of the parameters the module's data depends on, as one string.
   * Reading it in an effect makes the effect rerun for those parameters only.
   */
  readonly resolveInputs = $derived(JSON.stringify((this.module.resolveKeys ?? Object.keys(this.params)).map((key) => this.params[key])));

  /**
   * Whether what is on screen is what the settings ask for. While a course is
   * loading, and after a load has failed, the previous course stays on screen
   * under the new settings (its captions already carry the new course's name),
   * and exporting that would hand someone the wrong course.
   */
  readonly settled = $derived(this.data !== undefined && !this.loading && !this.error && this.dataInputs === this.resolveInputs);

  /** A name for the set: the module's first text setting, such as the course name. */
  readonly title = $derived.by(() => {
    const named = paramFields(this.module.params).find(([, field]) => field.kind === "text");
    const value = named ? this.params[named[0]] : undefined;
    return typeof value === "string" && value.trim() ? value.trim() : this.module.name;
  });

  /** Every setting back to how the studio opens. */
  reset(): void {
    this.params = defaultParams(this.module.params);
    this.frame = { ...DEFAULT_FRAME };
    this.sheet = { ...DEFAULT_SHEET };
    this.paletteId = PALETTES[0]!.id;
    this.selectedId = undefined;
  }

  /** The plan for one item under the current settings. Pure, so callers may run it for any item at any time. */
  planFor(item: ItemRef, params: ParamValues = $state.snapshot(this.params), frame: FrameConfigV1 = $state.snapshot(this.frame)): OrnamentPlan {
    return planOrnament(this.module.compose(this.data, item, params, frameContext(buildFrame(frame))), frame);
  }

  /** Runs the module's one asynchronous step. Returns a function that abandons the request if the settings move on. */
  resolve(): () => void {
    let stale = false;
    const inputs = this.resolveInputs;
    this.loading = true;
    this.error = undefined;
    this.module.resolve($state.snapshot(this.params), io).then(
      (data) => {
        if (stale) return;
        this.data = data;
        this.dataInputs = inputs;
        this.loading = false;
      },
      (error: unknown) => {
        if (stale) return;
        this.error = error instanceof Error ? error.message : String(error);
        this.loading = false;
      },
    );
    return () => {
      stale = true;
    };
  }

  /** Every ornament of the set, planned afresh under the current settings. */
  entries(): SetEntry[] {
    const params = $state.snapshot(this.params);
    const frame = $state.snapshot(this.frame);
    return this.items.map((item) => ({ item, plan: this.planFor(item, params, frame) }));
  }

  /** The files of a full-set download. */
  package(entries: readonly SetEntry[] = this.entries()): PackageFile[] {
    return exportPackage(entries, {
      title: this.title,
      kerfMm: this.frame.kerfMm,
      sheetWidthMm: this.sheet.widthMm,
      sheetHeightMm: this.sheet.heightMm,
      ...(this.attribution ? { attribution: this.attribution } : {}),
      project: { ...createProjectConfig(this.module.id, $state.snapshot(this.params)), frame: $state.snapshot(this.frame) },
    });
  }
}
