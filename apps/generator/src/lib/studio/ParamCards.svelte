<script lang="ts">
  import { FRAME_LIMITS, FRAME_SHAPES, paramFields, type BoxPlan, type FrameShape } from "@ornaments/core";
  import { t, tm, type MessageKey } from "#lib/i18n/i18n.ts";
  import Alert from "#lib/studio/Alert.svelte";
  import Icon from "#lib/studio/Icon.svelte";
  import NumberField from "#lib/studio/NumberField.svelte";
  import { PALETTES } from "#lib/studio/palette.ts";
  import PropCard from "#lib/studio/PropCard.svelte";
  import type { SheetNesting } from "#lib/studio/sheet-nesting.svelte.ts";
  import { SHEET_LIMITS, type StudioState } from "#lib/studio/studio.svelte.ts";

  let { studio, box, sheetCount, oversized, boxOversized, nesting, nested, canNest, onnest }: {
    studio: StudioState;
    box: BoxPlan | undefined;
    sheetCount: number | undefined;
    oversized: boolean;
    boxOversized: boolean;
    /** The nesting search for the set's sheets. */
    nesting: SheetNesting;
    /** The sheets counted here are the ones the search found. */
    nested: boolean;
    canNest: boolean;
    onnest: () => void;
  } = $props();

  const MM_PER_IN = 25.4;
  /** A length as it is shown, in the unit chosen: whole millimetres, or inches to a tenth. */
  const shownLength = (mm: number) => (studio.unit === "in" ? (mm / MM_PER_IN).toFixed(1) : String(Math.round(mm)));

  const shapeName = (shape: FrameShape) => t(`shape.${shape}`);
  const shapes = FRAME_SHAPES;
  const FRAME_NUMBERS = [
    { key: "sizeMm", label: "field.width", step: 1 },
    { key: "thicknessMm", label: "field.thickness", step: 0.1 },
    { key: "kerfMm", label: "field.kerf", step: 0.01 },
  ] as const;
  const label = (source: string) => tm(studio.module, source);
  // Lookups are how a set is chosen, so they live in the lead rail; everything else is a parameter.
  const fields = $derived(paramFields(studio.module.params).filter(([, field]) => field.kind !== "lookup"));
</script>

<PropCard id="card-ornament" title={t("card.ornament")}>
  <div class="field-row">
    <label for="f-shape">{t("field.shape")}</label>
    <span class="select-field">
      <select class="select" id="f-shape" bind:value={studio.frame.shape}>
        {#each shapes as shape (shape)}<option value={shape}>{shapeName(shape)}</option>{/each}
      </select>
      <Icon name="chevron" />
    </span>
  </div>
  {#each FRAME_NUMBERS as field (field.key)}
    <NumberField id="f-{field.key}" label={t(field.label)} unit="mm" display={studio.unit} revision={studio.revision} value={studio.frame[field.key]} min={FRAME_LIMITS[field.key].min} max={FRAME_LIMITS[field.key].max} step={field.step} onchange={(value) => (studio.frame[field.key] = value)} />
  {/each}
  <div class="field-row">
    <label for="f-palette">{t("field.palette")}</label>
    <span class="select-field">
      <select class="select" id="f-palette" bind:value={studio.paletteId}>
        {#each PALETTES as palette (palette.id)}<option value={palette.id}>{t(`palette.${palette.id}` as MessageKey)}</option>{/each}
      </select>
      <Icon name="chevron" />
    </span>
  </div>
</PropCard>

<!-- Built from the module's parameter schema: a module never ships its own controls. -->
<PropCard id="card-module" title={label(studio.module.name)}>
  {#each fields as [key, field] (key)}
    {#if field.kind === "number"}
      <NumberField id="p-{key}" label={label(field.label)} unit={field.unit} display={studio.unit} revision={studio.revision} value={Number(studio.params[key])} min={field.min} max={field.max} step={field.step} onchange={(value) => (studio.params[key] = value)} />
    {:else}
      <div class="field-row">
        <label for="p-{key}">{label(field.label)}</label>
        {#if field.kind === "boolean"}
          <span class="switch">
            <input id="p-{key}" type="checkbox" checked={studio.params[key] === true} onchange={(event) => (studio.params[key] = event.currentTarget.checked)} />
            <span class="track" aria-hidden="true"></span><span class="knob" aria-hidden="true"></span>
          </span>
        {:else if field.kind === "select"}
          <span class="select-field">
            <select class="select" id="p-{key}" value={studio.params[key]} onchange={(event) => (studio.params[key] = event.currentTarget.value)}>
              {#each field.options as option (option.value)}<option value={option.value}>{label(option.label)}</option>{/each}
            </select>
            <Icon name="chevron" />
          </span>
        {:else if field.kind === "text"}
          <input class="input" id="p-{key}" type="text" maxlength={field.maxLength} value={studio.params[key]} oninput={(event) => (studio.params[key] = event.currentTarget.value)} />
        {/if}
      </div>
    {/if}
  {/each}
</PropCard>

<PropCard id="card-export" title={t("card.set")}>
  <NumberField id="f-sheet-width" label={t("field.sheetWidth")} unit="mm" display={studio.unit} revision={studio.revision} value={studio.sheet.widthMm} min={SHEET_LIMITS.min} max={SHEET_LIMITS.max} step={1} onchange={(value) => (studio.sheet.widthMm = value)} />
  <NumberField id="f-sheet-height" label={t("field.sheetHeight")} unit="mm" display={studio.unit} revision={studio.revision} value={studio.sheet.heightMm} min={SHEET_LIMITS.min} max={SHEET_LIMITS.max} step={1} onchange={(value) => (studio.sheet.heightMm = value)} />
  <div class="field-row"><span class="field-label">{t("field.ornaments")}</span><span class="value">{studio.items.length}</span></div>
  <div class="field-row"><span class="field-label">{t("field.sheets")}</span><span class="value">{sheetCount ?? "…"}</span></div>
  {#if oversized}<Alert kind="warning">{t("field.oversized")}</Alert>{/if}
  <!-- Until a search has run the pieces are packed by their bounding boxes. Nesting is asked for: it takes a while, and any change to the set undoes it. -->
  {#if nesting.status === "running"}
    <p class="card-note" role="status">{t("nest.running", { current: nesting.current, total: nesting.total })}</p>
    <div class="card-action"><button type="button" class="btn btn-secondary btn-block" onclick={() => nesting.stop()}>{t("nest.stop")}</button></div>
  {:else}
    <p class="card-note" role="status">{nested ? t("nest.done") : t("nest.hint")}</p>
    {#if !nested}<div class="card-action"><button type="button" class="btn btn-secondary btn-block" disabled={!canNest} onclick={onnest}>{t("nest.start")}</button></div>{/if}
  {/if}
  {#if nesting.status === "error"}<Alert kind="error">{t("nest.failed")}</Alert>{/if}
  {#if nesting.fallback && nesting.status !== "idle"}<Alert kind="warning">{t("nest.fallback")}</Alert>{/if}
</PropCard>

<!-- The box the set is kept in. Core sizes it to the set; the one choice is whether to cut it. -->
<PropCard id="card-box" title={t("card.box")}>
  <div class="field-row">
    <label for="f-box">{t("field.boxInclude")}</label>
    <span class="switch">
      <input id="f-box" type="checkbox" bind:checked={studio.box.include} />
      <span class="track" aria-hidden="true"></span><span class="knob" aria-hidden="true"></span>
    </span>
  </div>
  {#if studio.box.include}
    <div class="field-row">
      <span class="field-label">{t("field.boxSize")}</span>
      <span class="value">{box ? t("box.size", { width: shownLength(box.layout.lid.widthMm), depth: shownLength(box.layout.lid.depthMm), height: shownLength(box.layout.heightMm), unit: t(studio.unit === "in" ? "unit.in" : "unit.mm") }) : "…"}</span>
    </div>
    <div class="field-row"><span class="field-label">{t("field.boxStacks")}</span><span class="value">{box?.layout.stacks ?? "…"}</span></div>
    <div class="field-row"><span class="field-label">{t("field.boxPerStack")}</span><span class="value">{box?.layout.perStack ?? "…"}</span></div>
    {#if boxOversized}<Alert kind="warning">{t("box.oversized")}</Alert>{/if}
  {/if}
</PropCard>
