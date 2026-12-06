<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "#lib/studio/Icon.svelte";

  // An error interrupts (role="alert"); a warning is read when the reader is next idle.
  let { kind, id, children }: { kind: "error" | "warning"; id?: string; children: Snippet } = $props();
</script>

<!-- The platform's alert: a tint behind, the solid colour on the icon, the message in the primary text colour. -->
<div class="alert alert-{kind}" {id} role={kind === "error" ? "alert" : "status"}>
  <Icon name={kind} />
  <p>{@render children()}</p>
</div>
