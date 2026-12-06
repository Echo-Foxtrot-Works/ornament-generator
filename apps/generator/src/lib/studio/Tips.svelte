<script lang="ts">
  import type { OrnamentPlan } from "@ornaments/core";
  import { t } from "#lib/i18n/i18n.ts";
  import Icon from "#lib/studio/Icon.svelte";
  import OrnamentPreview from "#lib/studio/OrnamentPreview.svelte";
  import type { Palette } from "#lib/studio/palette.ts";

  let { plan, palette, cutSheet, onclose }: { plan: OrnamentPlan | undefined; palette: Palette; cutSheet: string | undefined; onclose: () => void } = $props();

  // One step per slide, as the platform's Fabrication Tips walkthrough shows
  // them. The pictures are the studio's own: the ornament and cut sheet on screen now.
  const TIPS = [
    { id: "course", picture: "ornament" },
    { id: "layers", picture: "ornament" },
    { id: "size", picture: "sheet" },
    { id: "colours", picture: "sheet" },
    { id: "export", picture: "sheet" },
    { id: "assembly", picture: "ornament" },
  ] as const;

  let dialog: HTMLDialogElement;
  let index = $state(0);
  const tip = $derived(TIPS[index]!);

  export function open(): void {
    index = 0;
    dialog.showModal();
  }
</script>

<dialog bind:this={dialog} class="dialog" aria-labelledby="tips-title" {onclose}>
  <div class="dialog-header">
    <span id="tips-title">{t("tips.title")}</span><Icon name="info" /><span class="spacer" aria-hidden="true"></span>
    <span class="sr-only" aria-live="polite">{t("tips.step", { step: index + 1, count: TIPS.length, title: t(`tips.${tip.id}.title`) })}</span>
    <button type="button" class="btn-icon btn-icon-sm" aria-label={t("tips.close")} onclick={() => dialog.close()}><Icon name="close" /></button>
  </div>
  <div class="tips-scroll">
    <div class="dialog-media" aria-hidden="true">
      {#if tip.picture === "ornament" && plan}
        <OrnamentPreview {plan} {palette} label="" />
      {:else if tip.picture === "sheet" && cutSheet}
        <img src={cutSheet} alt="" />
      {/if}
    </div>
    <div class="dialog-body">
      <div class="tip-slide">
        <h3>{t(`tips.${tip.id}.title`)}</h3>
        <p>{t(`tips.${tip.id}.body1`)}</p>
        <p>{t(`tips.${tip.id}.body2`)}</p>
      </div>
    </div>
  </div>
  <div class="dialog-footer">
    <div class="dots" aria-hidden="true">{#each TIPS as entry, dot (entry.id)}<i aria-current={dot === index ? "true" : undefined}></i>{/each}</div>
    <span class="spacer" aria-hidden="true"></span>
    <button type="button" class="btn btn-secondary" disabled={index === 0} onclick={() => (index -= 1)}>{t("tips.back")}</button>
    {#if index < TIPS.length - 1}
      <button type="button" class="btn btn-primary" onclick={() => (index += 1)}>{t("tips.next")}</button>
    {:else}
      <button type="button" class="btn btn-primary" onclick={() => dialog.close()}>{t("tips.done")}</button>
    {/if}
  </div>
</dialog>
