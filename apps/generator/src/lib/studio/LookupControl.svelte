<script lang="ts">
  import type { LookupField, LookupOption } from "@ornaments/core";
  import { onDestroy } from "svelte";
  import { t } from "#lib/i18n/i18n.ts";
  import Alert from "#lib/studio/Alert.svelte";
  import { io } from "#lib/studio/io.ts";

  let { id, field, value, chosenLabel, label, onpick }: { id: string; field: LookupField; value: string; chosenLabel: string; label: (source: string) => string; onpick: (option: LookupOption | undefined) => void } = $props();

  /** The service takes 3 to 80 characters. */
  const QUERY = { min: 3, max: 80 };

  let query = $state("");
  let results = $state.raw<LookupOption[]>();
  let searching = $state(false);
  let failure = $state<string>();
  let request: AbortController | undefined;
  onDestroy(() => request?.abort());

  // Searching is a deliberate act (Enter or the button), not something that
  // happens as you type: the services behind it ask not to be used for autocomplete.
  async function search() {
    const asked = query.trim();
    if (asked.length < QUERY.min || searching) return;
    const mine = (request = new AbortController());
    searching = true;
    failure = undefined;
    try {
      const found = await field.search(asked, io, mine.signal);
      if (request === mine) results = found;
    } catch (error) {
      if (request === mine) failure = error instanceof Error ? error.message : String(error);
    } finally {
      if (request === mine) {
        request = undefined;
        searching = false;
      }
    }
  }

  function pick(option: LookupOption | undefined) {
    // A choice makes a search that is still out irrelevant.
    request?.abort();
    request = undefined;
    searching = false;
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
  <!-- The platform's full-width text entry in a lead rail is its prompt box; a query is short, so Enter searches. -->
  <div class="textarea lookup-query">
    <textarea
      rows="2"
      maxlength={QUERY.max}
      enterkeyhint="search"
      placeholder={label(field.placeholder)}
      aria-labelledby="{id}-heading"
      bind:value={query}
      onkeydown={(event) => {
        // An Enter that confirms an input-method composition is not a search; some report 229 after the composition ends.
        if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        void search();
      }}
    ></textarea>
    <span class="counter" aria-hidden="true">{query.length}/{QUERY.max}</span>
  </div>
  <!-- Busy keeps the button's width: the label stays in place, hidden, under the platform's busy mark. -->
  <button type="button" class="btn btn-secondary btn-block" aria-busy={searching} onclick={search} disabled={!searching && query.trim().length < QUERY.min}><span>{t("lookup.search")}</span></button>
  {#if value}<button type="button" class="btn btn-secondary btn-block" onclick={() => pick(undefined)}>{label(field.clearLabel)}</button>{/if}
  <div aria-live="polite">
    {#if searching}
      <p class="sr-only">{t("lookup.searching")}</p>
    {:else if failure}
      <Alert kind="error">{label(failure)}</Alert>
    {:else if results && !results.length}
      <p class="lookup-note">{t("lookup.none")}</p>
    {:else if results}
      <ul class="lookup-results">
        {#each results as option (option.value)}
          <li>
            <button type="button" class="select-option" title={option.label} onclick={() => pick(option)}>
              <strong>{option.label}</strong>
              {#if option.detail}<span>{option.detail}</span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>
