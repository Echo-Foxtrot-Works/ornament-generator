<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "#lib/studio/Icon.svelte";

  let { id, title, children }: { id: string; title: string; children: Snippet } = $props();
  let open = $state(true);
</script>

<!-- The platform's property card: a disclosure header over rows of `label … control`. -->
<section class="prop-card" aria-labelledby="{id}-title">
  <button type="button" class="prop-card-header" id="{id}-title" aria-expanded={open} aria-controls={id} onclick={() => (open = !open)}>{title}<Icon name="chevron" /></button>
  <div class="prop-card-body" {id} hidden={!open}>{@render children()}</div>
</section>
