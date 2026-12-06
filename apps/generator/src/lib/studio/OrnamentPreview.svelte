<script lang="ts">
  import { pathData, polygonBounds, type OrnamentPlan } from "@ornaments/core";
  import { FALLBACK_COLOUR, type Palette } from "#lib/studio/palette.ts";

  let { plan, palette, label }: { plan: OrnamentPlan; palette: Palette; label: string } = $props();

  const DEPTH: Record<string, number> = { back: 0, frame: 1, accent: 2 };
  const PAD = 4;

  const bounds = $derived(polygonBounds(plan.frame.silhouette));
  // Pieces arrive in assembly order, which is also back to front.
  const pieces = $derived([...plan.pieces].sort((a, b) => (DEPTH[a.layer] ?? 0) - (DEPTH[b.layer] ?? 0)));
</script>

<!-- The assembled ornament seen from the front. Each piece casts a small shadow on what is under it. -->
<svg viewBox="{bounds.minX - PAD} {bounds.minY - PAD} {bounds.maxX - bounds.minX + 2 * PAD} {bounds.maxY - bounds.minY + 2 * PAD}" role="img" aria-label={label}>
  {#each pieces as piece (piece.id)}
    {@const ink = piece.layer === "back" ? palette.engraveOnBack : palette.engrave}
    <g class="piece">
      {#each piece.polygons as polygon, index (index)}
        <path d={[polygon.outer, ...polygon.holes].map((ring) => pathData(ring, true)).join(" ")} fill={palette.materials[piece.material] ?? FALLBACK_COLOUR} fill-rule="evenodd" />
      {/each}
    </g>
    {#each piece.fills as polygon, index (index)}
      <path d={[polygon.outer, ...polygon.holes].map((ring) => pathData(ring, true)).join(" ")} fill={ink} fill-rule="evenodd" opacity="0.9" />
    {/each}
    {#each piece.scores as line, index (index)}
      <path d={pathData(line)} fill="none" stroke={ink} stroke-width="0.3" stroke-linejoin="round" opacity="0.8" />
    {/each}
  {/each}
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: 100%;
  }
  .piece {
    /* The platform's darkest neutral, thinned: no colour of the studio's own. */
    filter: drop-shadow(0.3px 0.6px 0.5px color-mix(in srgb, var(--color-bg-inverse) 40%, transparent));
  }
</style>
