<script lang="ts">
  import { CUT, ENGRAVE_FILL, materialSheets, ornamentSvg, paramFields, SCORE, type ItemRef, type LookupField, type OrnamentPlan, type PlanWarning, type SetEntry } from "@ornaments/core";
  import { onMount, tick, untrack } from "svelte";
  import "#lib/atomm/atomm-design.css";
  import "#lib/studio/studio.css";
  import { connectAtomm, type ExportUpdate } from "#lib/atomm/atomm-bridge.ts";
  import { atommExport, downloadFiles, studioFilename } from "#lib/atomm/export.ts";
  import { t, tm } from "#lib/i18n/i18n.ts";
  import { download, svgBlob, zipBlob } from "#lib/studio/download.ts";
  import Icon from "#lib/studio/Icon.svelte";
  import LookupControl from "#lib/studio/LookupControl.svelte";
  import OrnamentPreview from "#lib/studio/OrnamentPreview.svelte";
  import ParamCards from "#lib/studio/ParamCards.svelte";
  import Preview3D from "#lib/studio/Preview3D.svelte";
  import { safeFileName, StudioState } from "#lib/studio/studio.svelte.ts";
  import Tips from "#lib/studio/Tips.svelte";

  // Inside Atomm the platform draws the Export button and owns the download. Anywhere else the studio offers its own.
  const onPlatform = import.meta.env.VITE_SITE_ENV === "atomm";

  const studio = new StudioState();
  let view = $state<"2d" | "3d" | "export">("2d");

  // The module's asynchronous step reruns when a parameter its data depends on
  // changes, and only then: typing a caption must not fetch a course again.
  $effect(() => {
    void studio.resolveInputs;
    return untrack(() => studio.resolve());
  });

  // The lead rail shows every ornament of the set. Planning them all takes a
  // few hundred milliseconds, so they are redrawn one per tick, behind the
  // selected ornament, and a newer change abandons the pass.
  let thumbnails = $state.raw<Record<string, OrnamentPlan>>({});
  /**
   * The whole set, planned, with the items it was planned for. Sheets and the
   * set export read it only while those are still the items on screen: when a
   * new course arrives, everything derived from the set recomputes before the
   * effect below has run, and must not pair the new holes with the old plans.
   */
  let planned = $state.raw<{ items: readonly ItemRef[]; entries: SetEntry[] }>();
  $effect(() => {
    const items = studio.items;
    const params = $state.snapshot(studio.params);
    const frame = $state.snapshot(studio.frame);
    let plans = untrack(() => thumbnails);
    const entries: SetEntry[] = [];
    let next = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    planned = undefined;
    const step = () => {
      const item = items[next];
      if (!item) {
        // Drop plans left over from a longer set.
        thumbnails = Object.fromEntries(entries.map((entry) => [entry.item.id, entry.plan]));
        // A set with a hole that could not be planned is not a set to export.
        if (items.length && entries.length === items.length) planned = { items, entries };
        return;
      }
      next += 1;
      try {
        const plan = studio.planFor(item, params, frame);
        entries.push({ item, plan });
        plans = { ...plans, [item.id]: plan };
        thumbnails = plans;
      } catch (error) {
        // One hole the module cannot compose must not stop the rest from drawing.
        console.error(error);
      }
      timer = setTimeout(step, 0);
    };
    timer = setTimeout(step, 0);
    return () => clearTimeout(timer);
  });

  // ── Words. The studio's own come from its catalogue; the module's from the module. ──
  const label = (source: string) => tm(studio.module, source);
  const itemLabel = (item: ItemRef) => (item.message ? tm(studio.module, item.message.text, item.message.values) : item.label);
  const selectedLabel = $derived(studio.selected ? itemLabel(studio.selected) : "");
  /** A piece's name: the module's word for it, keeping the number a split region's pieces carry ("Bunker 2"). */
  function pieceLabel(name: string): string {
    const [, base = name, number] = /^(.*?)(?: (\d+))?$/.exec(name) ?? [];
    return number ? `${label(base)} ${number}` : label(base);
  }
  const warningText = (warning: PlanWarning) => t(`warning.${warning.code}`, { ...warning.values, ...(typeof warning.values.name === "string" ? { name: pieceLabel(warning.values.name) } : {}) });

  const lookups = $derived(paramFields(studio.module.params).filter((entry): entry is [string, LookupField] => entry[1].kind === "lookup"));
  const cutSheet = $derived(studio.current ? ornamentSvg(studio.current, { kerfMm: studio.frame.kerfMm }) : undefined);
  const cutSheetUrl = $derived(cutSheet ? `data:image/svg+xml,${encodeURIComponent(cutSheet)}` : undefined);
  const looseCount = $derived(studio.current?.pieces.filter((piece) => piece.kind === "loose").length ?? 0);
  const entries = $derived(planned && planned.items === studio.items ? planned.entries : undefined);
  const sheets = $derived(entries ? materialSheets(entries, { kerfMm: studio.frame.kerfMm, sheetWidthMm: studio.sheet.widthMm, sheetHeightMm: studio.sheet.heightMm }) : undefined);
  // Only the Export view lists the files, so only it pays for building them.
  const files = $derived(view === "export" && entries ? downloadFiles(studio, entries) : undefined);

  // ── Canvas zoom and pan (2D and Export). The 3D view has its own camera. ──
  const ZOOM = { min: 0.5, max: 4, step: 1.25 };
  let zoom = $state(1);
  let pan = $state({ x: 0, y: 0 });
  let drag: { x: number; y: number; panX: number; panY: number } | undefined;
  let scene = $state<Preview3D>();
  function zoomBy(factor: number) {
    if (view === "3d") scene?.zoom(factor);
    else zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, zoom * factor));
  }
  function fit() {
    if (view === "3d") scene?.fit();
    zoom = 1;
    pan = { x: 0, y: 0 };
  }
  function startPan(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (view === "3d") return;
    drag = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.panning = "";
  }
  function movePan(event: PointerEvent) {
    if (drag) pan = { x: drag.panX + event.clientX - drag.x, y: drag.panY + event.clientY - drag.y };
  }
  function endPan(event: PointerEvent & { currentTarget: HTMLElement }) {
    drag = undefined;
    delete event.currentTarget.dataset.panning;
  }

  // ── Lead rail collapse ──
  let collapsed = $state(false);
  let collapseButton = $state<HTMLButtonElement>();
  let expandButton = $state<HTMLButtonElement>();
  async function setCollapsed(next: boolean) {
    collapsed = next;
    await tick();
    (next ? expandButton : collapseButton)?.focus();
  }

  // ── Export ──
  let platformReady = $state(false);
  let platformSlow = $state(false);
  let exportUpdate = $state.raw<ExportUpdate>();
  onMount(() => {
    if (!onPlatform) return;
    const slow = window.setTimeout(() => (platformSlow = true), 8_000);
    const disconnect = connectAtomm((intent) => atommExport(studio, intent), () => (platformReady = true), (update) => (exportUpdate = update));
    return () => {
      window.clearTimeout(slow);
      disconnect();
    };
  });
  const exportNote = $derived.by(() => {
    if (!exportUpdate) return undefined;
    if (exportUpdate.phase === "preparing") return t("export.preparing");
    if (exportUpdate.phase === "error") return exportUpdate.message;
    return exportUpdate.intent === "openInStudio" ? t("export.sent", { item: selectedLabel }) : t("export.ready", { count: exportUpdate.fileCount });
  });

  function downloadOrnament() {
    if (cutSheet && studio.settled) download(studioFilename(studio), svgBlob(cutSheet));
  }
  function downloadSet() {
    if (!studio.settled) return;
    download(`${safeFileName(studio.title)}-set.zip`, zipBlob(studio.package(entries)));
  }

  let tips: Tips;
  let tipsButton: HTMLButtonElement;
  const kilobytes = (text: string) => `${Math.max(1, Math.round(text.length / 1024))} KB`;
</script>

<!-- Atomm's layout 3: lead rail, canvas, parameters rail. The platform draws its own top bar above this. -->
<div class="atomm-workbench">
  <!-- The stylesheet's rules are scoped as descendants of .atomm-workbench, so the app region is a child of it. -->
  <div class="gen-app">
  <div class="gen-body">
    <aside id="lead-rail" class="gen-rail gen-rail-lead" aria-label={label(studio.module.name)} hidden={collapsed}>
      <div class="gen-rail-header">
        <span class="gen-rail-title">{label(studio.module.name)}</span>
        <button bind:this={collapseButton} type="button" class="btn-plate" aria-label={t("rail.collapse")} aria-controls="lead-rail" aria-expanded="true" onclick={() => setCollapsed(true)}><Icon name="panel" /></button>
      </div>
      <div class="gen-rail-scroll">
        <div class="gen-rail-content">
          {#each lookups as [key, field] (key)}
            <LookupControl
              id="lookup-{key}"
              {field}
              {label}
              value={String(studio.params[key] ?? "")}
              chosenLabel={String((field.fills ? studio.params[field.fills] : undefined) ?? studio.params[key] ?? "")}
              onpick={(option) => {
                studio.params[key] = option?.value ?? "";
                if (option && field.fills) studio.params[field.fills] = option.label;
              }}
            />
          {/each}
          {#if studio.loading}<p class="lookup-note" role="status">{t("set.loading")}</p>{/if}
          {#if studio.error}<p class="field-message" role="alert">{label(studio.error)}</p>{/if}
          <div class="rail-section">
            <h4 id="set-heading">{t("set.heading", { count: studio.items.length })}</h4>
            <div class="thumb-grid-sm" role="listbox" aria-labelledby="set-heading">
              {#each studio.items as item (item.id)}
                {@const plan = thumbnails[item.id]}
                <button type="button" class="thumb thumb-sm" role="option" aria-selected={item.id === studio.selected?.id} onclick={() => (studio.selectedId = item.id)}>
                  <span class="thumb-card">{#if plan}<OrnamentPreview {plan} palette={studio.palette} label="" />{/if}</span>
                  <span class="thumb-label">{itemLabel(item)}</span>
                </button>
              {/each}
            </div>
          </div>
        </div>
      </div>
    </aside>

    <main class="gen-canvas" aria-label={t("canvas.label")}>
      {#if view === "3d" && studio.current && studio.selected}
        <Preview3D bind:this={scene} plan={studio.current} palette={studio.palette} thicknessMm={studio.frame.thicknessMm} label={t("canvas.threeD", { item: selectedLabel })} />
      {:else}
        <!-- Panning is a pointer convenience; the zoom buttons do the same job from the keyboard. -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="gen-canvas-stage" onpointerdown={startPan} onpointermove={movePan} onpointerup={endPan} onpointercancel={endPan}>
          {#if studio.current && studio.selected}
            <div class="artboard" class:sheet={view === "export"} style:transform="translate({pan.x}px, {pan.y}px) scale({zoom})">
              {#if view === "2d"}
                <OrnamentPreview plan={studio.current} palette={studio.palette} label={t("canvas.assembled", { item: selectedLabel })} />
              {:else}
                <img src={cutSheetUrl} alt={t("canvas.cutFile", { item: selectedLabel })} draggable="false" />
              {/if}
            </div>
          {:else}
            <p class="gen-canvas-hint">{studio.error ? label(studio.error) : t("canvas.empty")}</p>
          {/if}
        </div>
      {/if}

      {#if view === "export" && studio.selected}
        <div class="export-facts">
          <p>{t("export.studioFile", { file: studioFilename(studio), item: selectedLabel, count: studio.current?.pieces.length ?? 0 })}</p>
          <p class="legend"><i class="line" style:color={CUT}></i>{t("export.legendCut")} <i class="line" style:color={SCORE}></i>{t("export.legendScore")} <i style:background={ENGRAVE_FILL}></i>{t("export.legendEngrave")}</p>
          {#if files}
            <details>
              <summary>{t("export.files", { files: files.length, count: studio.items.length })}</summary>
              <ul>{#each files as file (file.filename)}<li><span>{file.filename}</span><span>{kilobytes(file.text)}</span></li>{/each}</ul>
            </details>
          {:else}
            <p>{t("export.listing")}</p>
          {/if}
          {#if studio.attribution}<p>{label(studio.attribution)}</p>{/if}
        </div>
      {/if}

      {#if collapsed}
        <button bind:this={expandButton} type="button" class="gen-rail-collapsed" aria-label={t("rail.expand")} aria-controls="lead-rail" aria-expanded="false" onclick={() => setCollapsed(false)}>
          <span class="gen-rail-title">{label(studio.module.name)}</span><Icon name="panel" />
        </button>
      {/if}
      <div class="gen-canvas-top">
        <div class="segmented segmented-tabs" role="group" aria-label={t("view.label")}>
          <button type="button" aria-pressed={view === "2d"} onclick={() => (view = "2d")}>{t("view.2d")}</button>
          <button type="button" aria-pressed={view === "3d"} onclick={() => (view = "3d")}>{t("view.3d")}</button>
          <button type="button" aria-pressed={view === "export"} onclick={() => (view = "export")}>{t("view.export")}</button>
        </div>
        <button bind:this={tipsButton} type="button" class="btn-tips gen-tips" onclick={() => tips.open()}><Icon name="tips" />{t("tips.button")}</button>
      </div>
      <div class="gen-canvas-bottom">
        <div class="zoom-cluster" role="group" aria-label={t("zoom.label")}>
          <button type="button" aria-label={t("zoom.out")} onclick={() => zoomBy(1 / ZOOM.step)}><Icon name="minus" /></button>
          {#if view !== "3d"}<span class="zoom-value" aria-live="polite">{Math.round(zoom * 100)}%</span>{/if}
          <button type="button" aria-label={t("zoom.in")} onclick={() => zoomBy(ZOOM.step)}><Icon name="plus" /></button>
          <button type="button" aria-label={t("zoom.fit")} onclick={fit}><Icon name="fit" /></button>
        </div>
        <!-- In the Export view the facts plate takes this corner, and carries the credit itself. -->
        {#if studio.attribution && view !== "export"}<p class="canvas-credit">{label(studio.attribution)}</p>{/if}
      </div>
    </main>

    <aside class="gen-rail gen-rail-params" aria-label={t("params.label")}>
      <div class="gen-params-header">
        <span class="params-summary">{#if studio.selected && studio.current}{t("params.summary", { item: selectedLabel, pieces: studio.current.pieces.length, loose: looseCount })}{/if}</span>
        <button type="button" class="btn btn-secondary" onclick={() => studio.reset()}><Icon name="reset" />{t("params.reset")}</button>
      </div>
      <div class="gen-rail-scroll">
        <div class="gen-params-content">
          <ParamCards {studio} sheetCount={sheets?.length} oversized={sheets?.some((sheet) => sheet.oversized) ?? false} />
          {#each studio.current?.warnings ?? [] as warning (warning.message)}
            <p class="field-message" role="status">{warningText(warning)}</p>
          {/each}
        </div>
      </div>
      <div class="gen-rail-footer export-footer">
        {#if onPlatform && !platformReady}
          <p class="export-note" role="status">{platformSlow ? t("export.slow") : t("export.connecting")}</p>
        {/if}
        <div data-atomm-export-button>
          {#if !onPlatform}<button type="button" class="btn btn-primary btn-block" onclick={downloadSet} disabled={!studio.settled || !studio.items.length}>{t("export.set")}</button>{/if}
        </div>
        {#if !onPlatform}<button type="button" class="btn btn-secondary btn-block" onclick={downloadOrnament} disabled={!studio.settled || !cutSheet}>{t("export.one")}</button>{/if}
        {#if exportNote}<p class="export-note" role="status" aria-live="polite">{exportNote}</p>{/if}
      </div>
    </aside>
  </div>
  </div>
  <Tips bind:this={tips} plan={studio.current} palette={studio.palette} cutSheet={cutSheetUrl} onclose={() => tipsButton.focus()} />
</div>
