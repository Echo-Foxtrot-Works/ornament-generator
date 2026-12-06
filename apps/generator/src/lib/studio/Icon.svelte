<script lang="ts" module>
  // Inline strokes on the platform's 16 px grid (20 for the two dialog glyphs): no icon font is loaded.
  const PATHS = {
    panel: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6 3v10"/>',
    chevron: '<path d="m4 6 4 4 4-4"/>',
    minus: '<path d="M4 8h8"/>',
    plus: '<path d="M8 4v8M4 8h8"/>',
    fit: '<path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/>',
    reset: '<path d="M3 8a5 5 0 1 0 1.5-3.6M3 3v3h3"/>',
    close: '<path d="m4 4 8 8M12 4l-8 8"/>',
    tips: '<path d="M7.5 15.5h5M8.5 17.8h3M10 2.2a5 5 0 0 1 3 9c-.6.5-.9 1.1-.9 1.8H7.9c0-.7-.3-1.3-.9-1.8a5 5 0 0 1 3-9Z"/>',
    error: '<circle cx="8" cy="8" r="6"/><path d="M8 5v3.5M8 11h.01"/>',
    warning: '<path d="M8 2.5 14 13H2L8 2.5Z"/><path d="M8 6.5v3M8 11h.01"/>',
    info: '<circle cx="10" cy="10" r="7.5"/><path d="M10 9.2v4.6M10 6.6h.01"/>',
  } as const;
  export type IconName = keyof typeof PATHS;
  const LARGE: readonly IconName[] = ["tips", "info"];
</script>

<script lang="ts">
  let { name }: { name: IconName } = $props();
  const large = $derived(LARGE.includes(name));
</script>

<!-- eslint-disable-next-line svelte/no-at-html-tags -- the markup is one of the constants above, never user input -->
<svg class="icon" class:icon-20={large} viewBox={large ? "0 0 20 20" : "0 0 16 16"} aria-hidden="true">{@html PATHS[name]}</svg>
