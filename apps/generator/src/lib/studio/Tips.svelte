<script lang="ts">
  import type { OrnamentPlan } from "@ornaments/core";
  import { t } from "#lib/i18n/i18n.ts";
  import Icon from "#lib/studio/Icon.svelte";
  import OrnamentPreview from "#lib/studio/OrnamentPreview.svelte";
  import type { Palette } from "#lib/studio/palette.ts";

  let { plan, lid, palette, cutSheet, onclose }: { plan: OrnamentPlan | undefined; lid: Pick<OrnamentPlan, "pieces"> | undefined; palette: Palette; cutSheet: string | undefined; onclose: () => void } = $props();

  // One step per slide, as the platform's Fabrication Tips walkthrough shows
  // them. The pictures are the studio's own: the ornament and cut sheet on screen now.
  const TIPS = [
    { id: "course", picture: "ornament" },
    { id: "layers", picture: "ornament" },
    { id: "size", picture: "sheet" },
    { id: "colours", picture: "sheet" },
    { id: "export", picture: "sheet" },
    { id: "assembly", picture: "ornament" },
    { id: "box", picture: "lid" },
  ] as const;

  let dialog: HTMLDialogElement;
  let forward: HTMLButtonElement;
  let index = $state(0);
  const tip = $derived(TIPS[index]!);
  const last = $derived(index === TIPS.length - 1);

  function back() {
    index -= 1;
    // Back is about to be disabled under the keyboard: a disabled button drops focus out of the dialog.
    if (index === 0) forward.focus();
  }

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
  <!-- As in the template: header, picture and footer stay put, and the body is the one area that scrolls. -->
  <div class="dialog-media" aria-hidden="true">
    {#if tip.picture === "ornament" && plan}
      <OrnamentPreview {plan} {palette} label="" />
    {:else if tip.picture === "lid" && (lid ?? plan)}
      <!-- With the box turned off there is no lid to show; the ornament stands in. -->
      <OrnamentPreview plan={(lid ?? plan)!} {palette} label="" />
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
  <div class="dialog-footer">
    <div class="dots" aria-hidden="true">{#each TIPS as entry, dot (entry.id)}<i aria-current={dot === index ? "true" : undefined}></i>{/each}</div>
    <span class="spacer" aria-hidden="true"></span>
    <button type="button" class="btn btn-secondary" disabled={index === 0} onclick={back}>{t("tips.back")}</button>
    <!-- One button whose label changes, so the focus it holds survives the last step. -->
    <button bind:this={forward} type="button" class="btn btn-primary" onclick={() => (last ? dialog.close() : (index += 1))}>{t(last ? "tips.done" : "tips.next")}</button>
  </div>
</dialog>
