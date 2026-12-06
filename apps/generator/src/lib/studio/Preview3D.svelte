<script lang="ts">
  import type { OrnamentPlan } from "@ornaments/core";
  import { onMount } from "svelte";
  import { t } from "#lib/i18n/i18n.ts";
  import type { Palette } from "#lib/studio/palette.ts";
  import type { Scene3D } from "#lib/studio/scene3d.ts";

  let { plan, palette, thicknessMm, label }: { plan: OrnamentPlan; palette: Palette; thicknessMm: number; label: string } = $props();

  let host: HTMLDivElement;
  let scene = $state.raw<Scene3D>();
  let failed = $state(false);

  onMount(() => {
    let gone = false;
    // three.js is most of the studio's weight, so it loads only when this view is opened.
    import("#lib/studio/scene3d.ts").then(
      (module) => {
        if (gone) return;
        try {
          scene = module.createScene(host);
        } catch {
          failed = true; // No WebGL: the 2D view still shows the ornament.
        }
      },
      () => (failed = true),
    );
    return () => {
      gone = true;
      scene?.dispose();
    };
  });

  $effect(() => scene?.show(plan, palette, thicknessMm));

  export const fit = () => scene?.fit();
  export const zoom = (factor: number) => scene?.zoom(factor);
</script>

<div class="scene" bind:this={host} role="img" aria-label={label}>
  {#if failed}<p class="gen-canvas-hint">{t("canvas.noWebGL")}</p>{/if}
</div>

<style>
  .scene {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    cursor: grab;
    touch-action: none;
  }
  .scene:active {
    cursor: grabbing;
  }
  .scene :global(canvas) {
    position: absolute;
    inset: 0;
  }
</style>
