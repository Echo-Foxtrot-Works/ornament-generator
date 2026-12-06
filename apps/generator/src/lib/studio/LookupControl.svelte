<script lang="ts">
  import type { LookupField, LookupOption } from "@ornaments/core";
  import { t } from "#lib/i18n/i18n.ts";
  import { io } from "#lib/studio/io.ts";

  let { id, field, value, chosenLabel, label, onpick }: { id: string; field: LookupField; value: string; chosenLabel: string; label: (source: string) => string; onpick: (option: LookupOption | undefined) => void } = $props();

  let query = $state("");
  let results = $state.raw<LookupOption[]>();
  let searching = $state(false);
  let failure = $state<string>();
  let latest = 0;

  // Searching is a deliberate act (Enter or the button), not something that
  // happens as you type: the services behind it ask not to be used for autocomplete.
  async function search() {
    const asked = query.trim();
    if (asked.length < 3 || searching) return;
    const ticket = (latest += 1);
    searching = true;
    failure = undefined;
    try {
      const found = await field.search(asked, io);
      if (ticket === latest) results = found;
    } catch (error) {
      if (ticket === latest) failure = error instanceof Error ? error.message : String(error);
    } finally {
      if (ticket === latest) searching = false;
    }
  }

  function pick(option: LookupOption | undefined) {
    results = undefined;
    query = "";
    onpick(option);
  }
</script>

<div class="rail-section lookup">
  <h4 id="{id}-heading">{label(field.label)}</h4>
  <p class="lookup-chosen">
    {#if value}
      <strong>{chosenLabel}</strong>
    {:else}
      {label(field.emptyLabel)}
    {/if}
  </p>
  <div class="lookup-row">
    <input
      class="input"
      type="search"
      placeholder={label(field.placeholder)}
      aria-labelledby="{id}-heading"
      bind:value={query}
      onkeydown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void search();
        }
      }}
    />
    <button type="button" class="btn btn-secondary" onclick={search} disabled={searching || query.trim().length < 3}>{searching ? t("lookup.searching") : t("lookup.search")}</button>
  </div>
  {#if value}<button type="button" class="btn btn-secondary btn-block" onclick={() => pick(undefined)}>{label(field.clearLabel)}</button>{/if}
  <div aria-live="polite">
    {#if failure}
      <p class="field-message" role="alert">{label(failure)}</p>
    {:else if results && !results.length}
      <p class="lookup-note">{t("lookup.none")}</p>
    {:else if results}
      <ul class="lookup-results">
        {#each results as option (option.value)}
          <li>
            <button type="button" onclick={() => pick(option)}>
              <strong>{option.label}</strong>
              {#if option.detail}<span>{option.detail}</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>
