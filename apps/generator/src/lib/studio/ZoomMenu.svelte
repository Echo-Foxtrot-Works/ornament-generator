<script lang="ts">
  import { t } from "#lib/i18n/i18n.ts";

  // The zoom readout's menu, ported from the platform's layout template: a menu
  // button, so focus moves into the menu and every item is an action.
  let { id, trigger, levels, open = $bindable(), onpick }: { id: string; trigger: HTMLButtonElement | undefined; levels: readonly number[]; open: boolean; onpick: (level: number) => void } = $props();

  let menu = $state<HTMLDivElement>();
  const items = () => [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];

  /** Above the readout, on its start edge. Fixed, so nothing the canvas clips can cut it off. */
  function place() {
    if (!menu || !trigger) return;
    const box = trigger.getBoundingClientRect();
    const rtl = getComputedStyle(trigger).direction === "rtl";
    menu.style.top = `${box.top - menu.offsetHeight - 4}px`;
    menu.style.left = rtl ? "auto" : `${box.left}px`;
    menu.style.right = rtl ? `${window.innerWidth - box.right}px` : "auto";
  }

  function close(refocus = true) {
    open = false;
    if (refocus) trigger?.focus();
  }

  $effect(() => {
    if (!open || !menu) return;
    place();
    items()[0]?.focus();
    const outside = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && (menu?.contains(target) || trigger?.contains(target))) return;
      // The click went somewhere on purpose: leave focus where it landed.
      close(false);
    };
    window.addEventListener("scroll", place, { capture: true, passive: true });
    window.addEventListener("resize", place);
    document.addEventListener("click", outside);
    return () => {
      window.removeEventListener("scroll", place, { capture: true });
      window.removeEventListener("resize", place);
      document.removeEventListener("click", outside);
    };
  });

  function keydown(event: KeyboardEvent) {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      list[(index + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      list[event.key === "Home" ? 0 : list.length - 1]?.focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      // Escape must not also close a dialog or leave the platform's frame.
      if (event.key === "Escape") event.preventDefault();
      close();
    }
  }
</script>

<div bind:this={menu} class="select-list zoom-menu" {id} role="menu" tabindex="-1" aria-label={t("zoom.level")} hidden={!open} onkeydown={keydown}>
  {#each levels as level (level)}
    <button
      type="button"
      class="select-option"
      role="menuitem"
      onclick={() => {
        onpick(level);
        close();
      }}>{t("zoom.percent", { percent: Math.round(level * 100) })}</button>
  {/each}
</div>

<style>
  .zoom-menu {
    position: fixed;
  }
</style>
