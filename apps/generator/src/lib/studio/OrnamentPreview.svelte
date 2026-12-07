<script lang="ts">
  import { pathData, polygonBounds, type OrnamentPlan } from "@ornaments/core";
  import { FALLBACK_COLOUR, inkFor, type Palette } from "#lib/studio/palette.ts";

  // Anything made of planned pieces lying on one another: an ornament, or the lid of the set's box.
  let { plan, palette, label }: { plan: Pick<OrnamentPlan, "pieces">; palette: Palette; label: string } = $props();

  const DEPTH: Record<string, number> = { back: 0, frame: 1, accent: 2, rim: 3, crown: 4 };
  const PAD = 4;

  // Every piece, not the body alone: a banner on the rim may hang over the edge.
  const bounds = $derived(polygonBounds(plan.pieces.flatMap((piece) => piece.polygons)));
  // Pieces arrive in assembly order, which is also back to front.
  const pieces = $derived([...plan.pieces].sort((a, b) => (DEPTH[a.layer] ?? 0) - (DEPTH[b.layer] ?? 0)));
</script>

<!-- The assembled ornament seen from the front, or the lid from above. Each piece casts a small shadow on what is under it. -->
<svg viewBox="{bounds.minX - PAD} {bounds.minY - PAD} {bounds.maxX - bounds.minX + 2 * PAD} {bounds.maxY - bounds.minY + 2 * PAD}" role="img" aria-label={label}>
  {#each pieces as piece (piece.id)}
    {@const ink = inkFor(palette, piece)}
    <g class="piece">
      {#each piece.polygons as polygon, index (index)}
        <path d={[polygon.outer, ...polygon.holes].map((ring) => pathData(ring, true)).join(" ")} fill={palette.materials[piece.material] ?? FALLBACK_COLOUR} fill-rule="evenodd" />
      {/each}
    </g>
    {#each piece.paints as paint (paint.id)}
      <path d={paint.polygons.flatMap((polygon) => [polygon.outer, ...polygon.holes]).map((ring) => pathData(ring, true)).join(" ")} fill={palette.materials[paint.material] ?? FALLBACK_COLOUR} fill-rule="evenodd" />
    {/each}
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
