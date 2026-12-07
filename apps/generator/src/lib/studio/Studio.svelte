<script lang="ts">
  import { boxEntry, CUT, ENGRAVE_FILL, exceedsSheet, materialSheets, ornamentSvg, paramFields, SCORE, sheetJobs, type ItemRef, type LookupField, type OrnamentPlan, type PlanWarning, type SetEntry } from "@ornaments/core";
  import { onMount, tick, untrack } from "svelte";
  import "#lib/atomm/atomm-design.css";
  import "#lib/studio/studio.css";
  import { connectAtomm } from "#lib/atomm/atomm-bridge.ts";
  import { atommExport, boxSvg, downloadFiles, setFilename, studioFilename } from "#lib/atomm/export.ts";
  import { t, tm } from "#lib/i18n/i18n.ts";
  import Alert from "#lib/studio/Alert.svelte";
  import { download, svgBlob, zipBlob } from "#lib/studio/download.ts";
  import Icon from "#lib/studio/Icon.svelte";
  import LookupControl from "#lib/studio/LookupControl.svelte";
  import OrnamentPreview from "#lib/studio/OrnamentPreview.svelte";
  import ParamCards from "#lib/studio/ParamCards.svelte";
  import Preview3D from "#lib/studio/Preview3D.svelte";
  import PropCard from "#lib/studio/PropCard.svelte";
  import { SheetNesting } from "#lib/studio/sheet-nesting.svelte.ts";
  import { StudioState } from "#lib/studio/studio.svelte.ts";
  import Tips from "#lib/studio/Tips.svelte";
  import ZoomMenu from "#lib/studio/ZoomMenu.svelte";

  // Inside Atomm the platform draws the Export button and owns the download. Anywhere else the studio offers its own.
  const onPlatform = import.meta.env.VITE_SITE_ENV === "atomm";

  const studio = new StudioState();
  let view = $state<"2d" | "3d" | "export">("2d");

  // The module's asynchronous step reruns when a parameter its data depends on
  // changes, and only then: typing a caption must not fetch a course again.
  $effect(() => {
    void studio.resolveInputs;
    untrack(() => studio.resolve());
  });
  /** The nesting search for the set's sheets. What it finds is used for as long as the set and the stock stay as they were. */
  const nesting = new SheetNesting();
  onMount(() => () => {
    studio.dispose();
    nesting.dispose();
  });

  // A load that takes long enough to notice shows its progress over the canvas.
  // There is no percentage to report, so the number is the time it has taken.
  const PROGRESS_AFTER_MS = 200;
  let waiting = $state(false);
  let elapsed = $state(0);
  $effect(() => {
    if (!studio.loading) return;
    const started = Date.now();
    const show = setTimeout(() => {
      elapsed = 0;
      waiting = true;
    }, PROGRESS_AFTER_MS);
    const clock = setInterval(() => (elapsed = Math.round((Date.now() - started) / 1000)), 1000);
    return () => {
      clearTimeout(show);
      clearInterval(clock);
      waiting = false;
    };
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
    // Only the frame settings a plan depends on: kerf and thickness change no plan, so they must not replan the set.
    void studio.planFrame;
    const frame = untrack(() => $state.snapshot(studio.frame));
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

  /** Something the module wants said about its data, such as a club with more holes than are shown. Core's contract has no accessor for it yet. */
  const notice = $derived.by(() => {
    const data: unknown = studio.data;
    return typeof data === "object" && data !== null && "notice" in data && typeof data.notice === "string" && data.notice ? data.notice : undefined;
  });

  // ── The set, as a listbox: one tab stop, arrows move through the grid, and focus follows the selection. ──
  const SET_COLUMNS = 3;
  let setList = $state<HTMLDivElement>();
  async function selectByKey(event: KeyboardEvent & { currentTarget: HTMLElement }) {
    const items = studio.items;
    // The box, when there is one, is the tile after the last ornament.
    const index = studio.boxShown ? items.length : items.findIndex((item) => item.id === studio.selected?.id);
    const last = items.length - (studio.box.include ? 0 : 1);
    if (index < 0) return;
    const forward = getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
    const row = (position: number) => Math.floor(position / SET_COLUMNS);
    let next: number;
    if (event.key === "ArrowRight") next = index + forward;
    else if (event.key === "ArrowLeft") next = index - forward;
    else if (event.key === "ArrowUp") next = index >= SET_COLUMNS ? index - SET_COLUMNS : index;
    // Down from above a short last row lands on its last tile.
    else if (event.key === "ArrowDown") next = row(index) < row(last) ? Math.min(last, index + SET_COLUMNS) : index;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    const to = Math.min(last, Math.max(0, next));
    if (to === index) return;
    const target = items[to];
    if (target) studio.select(target.id);
    else studio.selectBox();
    await tick();
    setList?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }

  const lookups = $derived(paramFields(studio.module.params).filter((entry): entry is [string, LookupField] => entry[1].kind === "lookup"));
  const looseCount = $derived(studio.current?.pieces.filter((piece) => piece.kind === "loose").length ?? 0);
  const entries = $derived(planned && planned.items === studio.items ? planned.entries : undefined);
  // The box is sized from every ornament of the set, so it arrives with the last of them.
  const box = $derived(entries ? studio.planBox(entries) : undefined);
  /** What the canvas shows flat: the selected ornament, or the lid of the box. */
  const shown = $derived(studio.boxShown ? (box ? { pieces: box.lid } : undefined) : studio.current);
  const shownLabel = $derived(studio.boxShown ? t("box.name") : selectedLabel);
  /** How many pieces the file for what is shown holds. */
  const shownPieces = $derived(studio.boxShown ? (box?.pieces.length ?? 0) : (studio.current?.pieces.length ?? 0));
  const ornamentSheet = $derived(studio.current ? ornamentSvg(studio.current, { kerfMm: studio.frame.kerfMm, credit: studio.attribution }) : undefined);
  const dataUrl = (svg: string | undefined) => (svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : undefined);
  // ── The set on sheets: every piece of one material together, so a colour of stock is stained and cut once. ──
  const sheetOptions = $derived({ kerfMm: studio.frame.kerfMm, sheetWidthMm: studio.sheet.widthMm, sheetHeightMm: studio.sheet.heightMm, credit: studio.attribution });
  const sheetEntries = $derived(entries ? [...entries, ...(box ? [boxEntry(box)] : [])] : undefined);
  const sheets = $derived(sheetEntries ? materialSheets(sheetEntries, sheetOptions, nesting.plans) : undefined);
  /** Whether a piece is larger than the stock. The sheets themselves say so: they know which way a piece may be turned to fit. */
  const oversized = $derived(entries ? exceedsSheet(entries, sheetOptions) : false);
  const boxOversized = $derived(box ? exceedsSheet([boxEntry(box)], sheetOptions) : false);
  /** Every sheet that could be searched is drawn from what the search found: nothing has changed since. */
  const nested = $derived(nesting.status === "done" && !!sheets?.some((sheet) => sheet.searched) && sheets.every((sheet) => sheet.searched || sheet.oversized));
  function nest() {
    if (sheetEntries && studio.settled) nesting.start(sheetJobs(sheetEntries, sheetOptions));
  }
  /** The sheet picked in the Export view, by its file name. It is what the canvas shows, and what is sent, only in that view. */
  let sheetFile = $state<string>();
  const pickedSheet = $derived(view === "export" ? sheets?.find((sheet) => sheet.fileName === sheetFile) : undefined);
  // Choosing an ornament, or the box, is choosing to see that.
  $effect(() => {
    void studio.selected?.id;
    void studio.boxShown;
    sheetFile = undefined;
  });
  /** The file of what is selected alone: the ornament, or the box. */
  const itemSheet = $derived(studio.boxShown ? (box ? boxSvg(studio, box) : undefined) : ornamentSheet);
  const cutSheet = $derived(pickedSheet ? pickedSheet.svg : itemSheet);

  // ── The Export view's canvas: every file that can be sent, side by side at one scale. The selected
  // ornament or box comes first, then each sheet of the set, so what nesting did to them is there to see. ──
  /** The size an export states for itself, in mm. */
  function svgSize(svg: string): { widthMm: number; heightMm: number } {
    const size = /width="([\d.]+)mm" height="([\d.]+)mm"/.exec(svg);
    return { widthMm: Number(size?.[1]) || 1, heightMm: Number(size?.[2]) || 1 };
  }
  interface Tile { file: string; name: string; alt: string; url: string | undefined; widthMm: number; heightMm: number }
  const tiles = $derived.by((): Tile[] => {
    if (view !== "export" || !itemSheet) return [];
    const item: Tile = { file: "", name: studioFilename(studio), alt: studio.boxShown ? t("canvas.boxCut") : t("canvas.cutFile", { item: selectedLabel }), url: dataUrl(itemSheet), ...svgSize(itemSheet) };
    return [item, ...(sheets ?? []).map((sheet) => ({ file: sheet.fileName, name: sheet.fileName, alt: t("canvas.sheetCut", { file: sheet.fileName }), url: dataUrl(sheet.svg), widthMm: sheet.widthMm, heightMm: sheet.heightMm }))];
  });
  /** The room the artboard has, in CSS pixels, before any zoom. */
  let boardWidth = $state(0);
  let boardHeight = $state(0);
  const TILE = { gapPx: 12, labelPx: 20 } as const;
  /** The number of columns that draws the tiles largest with all of them in view, and the scale that gives, in pixels per mm. */
  const tileLayout = $derived.by(() => {
    let best = { columns: 1, scale: 0 };
    if (!tiles.length || !boardWidth || !boardHeight) return best;
    const widest = Math.max(...tiles.map((tile) => tile.widthMm));
    const tallest = Math.max(...tiles.map((tile) => tile.heightMm));
    for (let columns = 1; columns <= tiles.length; columns++) {
      const rows = Math.ceil(tiles.length / columns);
      const across = (boardWidth - TILE.gapPx * (columns - 1)) / columns / widest;
      const down = (boardHeight - TILE.gapPx * (rows - 1) - TILE.labelPx * rows) / rows / tallest;
      const scale = Math.min(across, down);
      if (scale > best.scale) best = { columns, scale };
    }
    return best;
  });
  // Only the Export view lists the files, so only it pays for building them.
  const files = $derived(view === "export" && entries ? downloadFiles(studio, entries, nesting.plans) : undefined);

  // ── Canvas zoom and pan (2D and Export), ported from the platform's template. The 3D view has its own camera. ──
  // Zoom is a free value: the wheel and a pinch scale continuously around the pointer,
  // dragging pans, and the readout's menu lists a few levels as shortcuts.
  const ZOOM = { min: 0.5, max: 4, step: 1.25, levels: [0.5, 0.75, 1, 2, 4] } as const;
  let zoom = $state(1);
  let pan = $state({ x: 0, y: 0 });
  let panning = $state(false);
  let drag: { x: number; y: number; panX: number; panY: number; tile: string | undefined } | undefined;
  let canvas = $state<HTMLElement>();
  let scene = $state<Preview3D>();
  let zoomTrigger = $state<HTMLButtonElement>();
  let zoomOpen = $state(false);
  // The readout, and so its menu, exists only in the flat views.
  $effect(() => {
    if (view === "3d") zoomOpen = false;
  });
  const clampZoom = (level: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, level));
  /** Scales around a point of the window: what is under it stays under it, so the pan takes up the difference. Without a point, around the canvas centre. */
  function zoomTo(level: number, atX?: number, atY?: number) {
    const box = canvas?.getBoundingClientRect();
    // The artboard is centred on the canvas, and scales about its own centre.
    const dx = box && atX !== undefined ? atX - box.left - box.width / 2 : 0;
    const dy = box && atY !== undefined ? atY - box.top - box.height / 2 : 0;
    const ratio = clampZoom(level) / zoom;
    pan = { x: dx - (dx - pan.x) * ratio, y: dy - (dy - pan.y) * ratio };
    zoom *= ratio;
  }
  function zoomBy(factor: number) {
    if (view === "3d") scene?.zoom(factor);
    else zoomTo(zoom * factor);
  }
  function fit() {
    if (view === "3d") scene?.fit();
    zoom = 1;
    pan = { x: 0, y: 0 };
  }
  function startPan(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (view === "3d" || event.button) return;
    // The stage captures the pointer to pan, which takes the click from a tile under it: the tile is remembered here instead.
    const tile = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tile]")?.dataset.tile : undefined;
    drag = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y, tile };
    event.currentTarget.setPointerCapture(event.pointerId);
    panning = true;
  }
  function movePan(event: PointerEvent) {
    if (drag) pan = { x: drag.panX + event.clientX - drag.x, y: drag.panY + event.clientY - drag.y };
  }
  /** A press on a tile that ends where it began picks that file; one that moved was a pan. */
  const TAP_PX = 4;
  function endPan(event?: PointerEvent) {
    if (event?.type === "pointerup" && drag?.tile !== undefined && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= TAP_PX) sheetFile = drag.tile || undefined;
    drag = undefined;
    panning = false;
  }
  /**
   * Wheel and pinch on the 2D stage. A trackpad pinch reaches the page as a wheel
   * event, so one listener covers both; two fingers on a touch screen come through
   * touchmove. Both must be able to stop the page from scrolling or zooming instead,
   * so the listeners are added by hand, not passive.
   */
  function gestures(stage: HTMLElement) {
    let pinch: { gap: number; zoom: number } | undefined;
    const gap = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      // A mouse wheel may report lines rather than pixels.
      const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      zoomTo(zoom * Math.exp(-pixels / 400), event.clientX, event.clientY);
    };
    const touchstart = (event: TouchEvent) => {
      const [a, b] = event.touches;
      if (event.touches.length !== 2 || !a || !b) return;
      pinch = { gap: gap(a, b), zoom };
      // The first finger already started a pan: drop it, or the pinch pans as well.
      endPan();
    };
    const touchmove = (event: TouchEvent) => {
      const [a, b] = event.touches;
      if (!pinch || event.touches.length !== 2 || !a || !b) return;
      event.preventDefault();
      zoomTo(pinch.zoom * (gap(a, b) / pinch.gap), (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
    };
    const touchend = () => (pinch = undefined);
    stage.addEventListener("wheel", wheel, { passive: false });
    stage.addEventListener("touchstart", touchstart, { passive: true });
    stage.addEventListener("touchmove", touchmove, { passive: false });
    stage.addEventListener("touchend", touchend);
    stage.addEventListener("touchcancel", touchend);
    return {
      destroy() {
        stage.removeEventListener("wheel", wheel);
        stage.removeEventListener("touchstart", touchstart);
        stage.removeEventListener("touchmove", touchmove);
        stage.removeEventListener("touchend", touchend);
        stage.removeEventListener("touchcancel", touchend);
      },
    };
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
  /** What the last export did, in words fixed when it happened: the ornament it names is the one that was sent, whatever is selected since. */
  let exportNote = $state<string>();
  let exportedItem = "";
  let exportedFiles = 0;
  onMount(() => {
    if (!onPlatform) return;
    const slow = window.setTimeout(() => (platformSlow = true), 8_000);
    const disconnect = connectAtomm(
      (intent) => {
        exportedItem = pickedSheet?.fileName ?? shownLabel;
        return atommExport(studio, intent, { box, sheet: pickedSheet, nestPlans: nesting.plans, zipped: (count) => (exportedFiles = count) });
      },
      () => (platformReady = true),
      (update) => {
        if (update.phase === "preparing") exportNote = t("export.preparing");
        else if (update.phase === "error") exportNote = update.message;
        else exportNote = update.intent === "openInStudio" ? t("export.sent", { item: exportedItem }) : t("export.ready", { count: exportedFiles });
      },
    );
    return () => {
      window.clearTimeout(slow);
      disconnect();
    };
  });
  function downloadOrnament() {
    if (cutSheet && studio.settled) download(studioFilename(studio, pickedSheet), svgBlob(cutSheet));
  }
  function downloadSet() {
    if (!studio.settled) return;
    download(setFilename(studio), zipBlob(studio.package(entries, nesting.plans)));
  }

  let tips: Tips;
  let tipsButton: HTMLButtonElement;
  const kilobytes = (text: string) => Math.max(1, Math.round(text.length / 1024));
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
              onpick={(option) => studio.choose(key, field, option)}
            />
          {/each}
          <!-- Beside the control that started the load, with the way forward. Progress is on the canvas. -->
          {#if studio.error}
            <div class="rail-section">
              <Alert kind="error">{label(studio.error)}</Alert>
              {#if studio.canRetry}<button type="button" class="btn btn-secondary btn-block" onclick={() => studio.retry()}>{t("load.retry")}</button>{/if}
            </div>
          {/if}
          {#if notice}<Alert kind="warning">{label(notice)}</Alert>{/if}
          <div class="rail-section">
            <h4 id="set-heading">{t("set.heading", { count: studio.items.length })}</h4>
            <div bind:this={setList} class="thumb-grid-sm" role="listbox" aria-labelledby="set-heading">
              {#each studio.items as item (item.id)}
                {@const plan = thumbnails[item.id]}
                {@const selected = !studio.boxShown && item.id === studio.selected?.id}
                <button type="button" class="thumb thumb-sm" role="option" aria-selected={selected} tabindex={selected ? 0 : -1} onclick={() => studio.select(item.id)} onkeydown={selectByKey}>
                  <!-- The picture is decoration: the label names the hole. -->
                  <span class="thumb-card" aria-hidden="true">{#if plan}<OrnamentPreview {plan} palette={studio.palette} label="" />{/if}</span>
                  <span class="thumb-label">{itemLabel(item)}</span>
                </button>
              {/each}
              <!-- The box the set is kept in: one more thing to look at and to cut, after the last ornament. -->
              {#if studio.box.include && studio.items.length}
                <button type="button" class="thumb thumb-sm" role="option" aria-selected={studio.boxShown} tabindex={studio.boxShown ? 0 : -1} onclick={() => studio.selectBox()} onkeydown={selectByKey}>
                  <span class="thumb-card" aria-hidden="true">{#if box}<OrnamentPreview plan={{ pieces: box.lid }} palette={studio.palette} label="" />{/if}</span>
                  <span class="thumb-label">{t("box.name")}</span>
                </button>
              {/if}
            </div>
          </div>
          {#if studio.attribution}<p class="rail-credit">{label(studio.attribution)}</p>{/if}
          <!-- The notices of the software and typeface this is built with. A file the build writes beside the
               page, not a route, so there is nothing to resolve: the bare relative name is right wherever the page is served from. -->
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
          <a class="rail-credit" href="licenses.txt" target="_blank" rel="noopener">{t("credits.licences")}</a>
        </div>
      </div>
    </aside>

    <main bind:this={canvas} class="gen-canvas" aria-label={t("canvas.label")}>
      {#if view === "3d" && studio.boxShown && box}
        <Preview3D bind:this={scene} {box} palette={studio.palette} thicknessMm={studio.frame.thicknessMm} label={t("canvas.box3d")} />
      {:else if view === "3d" && !studio.boxShown && studio.current && studio.selected}
        <Preview3D bind:this={scene} plan={studio.current} palette={studio.palette} thicknessMm={studio.frame.thicknessMm} label={t("canvas.threeD", { item: selectedLabel })} />
      {:else}
        <!-- Panning is a pointer convenience; the zoom buttons do the same job from the keyboard. -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="gen-canvas-stage" data-panning={panning ? "" : undefined} use:gestures onpointerdown={startPan} onpointermove={movePan} onpointerup={endPan} onpointercancel={() => endPan()}>
          {#if shown && studio.selected}
            <div class="artboard" bind:clientWidth={boardWidth} bind:clientHeight={boardHeight} style:transform="translate({pan.x}px, {pan.y}px) scale({zoom})">
              {#if view === "export"}
                <!-- Every file that can be sent. The one picked is what Open in Studio sends; the card's select says the same. -->
                <div class="sheet-grid" role="group" aria-label={t("export.pick")} style:--tile-width="{Math.max(...tiles.map((tile) => tile.widthMm), 0) * tileLayout.scale}px" style:grid-template-columns="repeat({tileLayout.columns}, max-content)">
                  {#each tiles as tile (tile.file)}
                    <button type="button" class="sheet-tile" title={tile.name} data-tile={tile.file} aria-pressed={(pickedSheet?.fileName ?? "") === tile.file} onclick={() => (sheetFile = tile.file || undefined)}>
                      <img src={tile.url} alt={tile.alt} draggable="false" style:width="{tile.widthMm * tileLayout.scale}px" style:height="{tile.heightMm * tileLayout.scale}px" />
                      <span>{tile.name}</span>
                    </button>
                  {/each}
                </div>
              {:else}
                <OrnamentPreview plan={shown} palette={studio.palette} label={studio.boxShown ? t("canvas.boxLid") : t("canvas.assembled", { item: selectedLabel })} />
              {/if}
            </div>
          {:else}
            <p class="gen-canvas-hint">{studio.unplannable && !studio.boxShown ? t("canvas.unplannable", { item: selectedLabel }) : studio.error ? label(studio.error) : t("canvas.empty")}</p>
          {/if}
        </div>
      {/if}

      <!-- The template's computing state, in place of the preview: while a set loads, what was on screen is not what the settings say. -->
      {#if waiting}
        <div class="canvas-progress">
          <div class="gen-progress">
            <span class="stage" role="status">{t("progress.stage")}</span><span class="value">{t("progress.elapsed", { seconds: elapsed })}</span>
            <button type="button" class="btn btn-secondary btn-sm" onclick={() => studio.cancel()}>{t("progress.cancel")}</button>
          </div>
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
          <button type="button" aria-label={t("zoom.out")} onclick={() => zoomBy(1 / ZOOM.step)}><Icon name="minus" /><span class="tooltip" aria-hidden="true">{t("zoom.out")}</span></button>
          <!-- The 3D camera has no percentage to show; its zoom is the two buttons and the wheel. -->
          {#if view !== "3d"}
            <button
              bind:this={zoomTrigger}
              type="button"
              class="zoom-value"
              aria-haspopup="true"
              aria-expanded={zoomOpen}
              aria-controls="zoom-levels"
              onclick={() => (zoomOpen = !zoomOpen)}
              onkeydown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                zoomOpen = true;
              }}>{t("zoom.percent", { percent: Math.round(zoom * 100) })}</button>
          {/if}
          <button type="button" aria-label={t("zoom.in")} onclick={() => zoomBy(ZOOM.step)}><Icon name="plus" /><span class="tooltip" aria-hidden="true">{t("zoom.in")}</span></button>
          <button type="button" aria-label={t("zoom.fit")} onclick={fit}><Icon name="fit" /><span class="tooltip" aria-hidden="true">{t("zoom.fit")}</span></button>
        </div>
      </div>
    </main>

    <aside class="gen-rail gen-rail-params" aria-label={t("params.label")}>
      <div class="gen-params-header">
        <!-- Display only: the studio holds millimetres and the files are written in millimetres. -->
        <div class="segmented" role="group" aria-label={t("units.label")}>
          <button type="button" aria-pressed={studio.unit === "mm"} onclick={() => (studio.unit = "mm")}>{t("unit.mm")}</button>
          <button type="button" aria-pressed={studio.unit === "in"} onclick={() => (studio.unit = "in")}>{t("units.inch")}</button>
        </div>
        <button type="button" class="btn btn-secondary" onclick={() => studio.reset()}><Icon name="reset" />{t("params.reset")}</button>
      </div>
      <div class="gen-rail-scroll">
        <div class="gen-params-content">
          <ParamCards {studio} {box} sheetCount={sheets?.length} {oversized} {boxOversized} {nesting} {nested} canNest={!!sheetEntries && studio.settled} onnest={nest} />
          <!-- What the settings come to: derived results sit in cards at the bottom of the stack, not on the canvas. -->
          {#if studio.selected && shown}
            <PropCard id="card-selected" title={t("card.selected")}>
              <div class="field-row"><span class="field-label">{shownLabel}</span></div>
              <div class="field-row"><span class="field-label">{t("field.pieces")}</span><span class="value">{shownPieces}</span></div>
              <!-- Nothing small is glued onto the box. -->
              {#if !studio.boxShown}<div class="field-row"><span class="field-label">{t("field.loose")}</span><span class="value">{looseCount}</span></div>{/if}
            </PropCard>
          {/if}
          {#each (studio.boxShown ? box?.warnings : studio.current?.warnings) ?? [] as warning (warning.message)}
            <Alert kind="warning">{warningText(warning)}</Alert>
          {/each}
          {#if view === "export" && studio.selected}
            <PropCard id="card-files" title={t("card.files")}>
              <!-- What the canvas shows, and what Open in Studio sends: this ornament, or one sheet of the set, every piece of one material. -->
              <div class="field-row">
                <label for="f-cut-file">{t("export.pick")}</label>
                <span class="select-field">
                  <select class="select" id="f-cut-file" value={pickedSheet?.fileName ?? ""} onchange={(event) => (sheetFile = event.currentTarget.value || undefined)}>
                    <option value="">{shownLabel}</option>
                    {#each sheets ?? [] as sheet (sheet.fileName)}<option value={sheet.fileName}>{sheet.fileName}</option>{/each}
                  </select>
                  <Icon name="chevron" />
                </span>
              </div>
              <p class="card-note">{pickedSheet ? t("export.studioSheet", { file: studioFilename(studio, pickedSheet), count: pickedSheet.pieceCount }) : t("export.studioFile", { file: studioFilename(studio), item: shownLabel, count: shownPieces })}</p>
              <p class="card-note legend"><i class="line" style:color={CUT}></i>{t("export.legendCut")} <i class="line" style:color={SCORE}></i>{t("export.legendScore")} <i style:background={ENGRAVE_FILL}></i>{t("export.legendEngrave")}</p>
              {#if files}
                <p class="card-note">{t("export.files", { files: files.length, count: studio.items.length })}</p>
                <ul class="file-list">{#each files as file (file.filename)}<li><span>{file.filename}</span><span>{t("unit.kb", { size: kilobytes(file.text) })}</span></li>{/each}</ul>
              {:else}
                <p class="card-note">{t("export.listing")}</p>
              {/if}
            </PropCard>
          {/if}
        </div>
      </div>
      <div class="gen-rail-footer">
        {#if onPlatform && !platformReady}
          <p class="export-note" role="status">{platformSlow ? t("export.slow") : t("export.connecting")}</p>
        {/if}
        <div data-atomm-export-button>
          {#if !onPlatform}<button type="button" class="btn btn-primary btn-block" onclick={downloadSet} disabled={!studio.settled || !studio.items.length}>{t("export.set")}</button>{/if}
        </div>
        {#if !onPlatform}<button type="button" class="btn btn-secondary btn-block" onclick={downloadOrnament} disabled={!studio.settled || !cutSheet}>{t(pickedSheet ? "export.sheet" : studio.boxShown ? "export.box" : "export.one")}</button>{/if}
        {#if exportNote}<p class="export-note" role="status" aria-live="polite">{exportNote}</p>{/if}
      </div>
    </aside>
  </div>
  </div>
  <!-- Outside the app region, whose container query would otherwise be what a fixed box is placed against. -->
  <ZoomMenu id="zoom-levels" trigger={zoomTrigger} levels={ZOOM.levels} bind:open={zoomOpen} onpick={(level) => (zoom = clampZoom(level))} />
  <!-- The tips are about the ornaments, whatever the canvas shows: their pictures are the selected ornament's. -->
  <Tips bind:this={tips} plan={studio.current} lid={box ? { pieces: box.lid } : undefined} palette={studio.palette} cutSheet={dataUrl(ornamentSheet)} onclose={() => tipsButton.focus()} />
</div>
