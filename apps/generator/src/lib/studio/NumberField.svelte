<script lang="ts">
  import { t } from "#lib/i18n/i18n.ts";

  let { id, label, unit, value, min, max, step, onchange }: { id: string; label: string; unit?: string; value: number; min: number; max: number; step: number; onchange: (value: number) => void } = $props();

  let message = $state<string>();

  // One field per value. A number that cannot be used stays visible with the reason beside it, and changes nothing.
  function commit(input: HTMLInputElement) {
    const typed = Number(input.value.replace(",", "."));
    if (input.value.trim() === "" || !Number.isFinite(typed)) {
      message = t("number.invalid");
    } else if (typed < min || typed > max) {
      message = t("number.range", { min, max });
    } else {
      message = undefined;
      onchange(step >= 1 ? Math.round(typed) : typed);
    }
  }
</script>

<div class="field-row">
  <label for={id}>{label}</label>
  <span class="input-number">
    <input {id} {value} inputmode="decimal" aria-invalid={message ? "true" : undefined} aria-describedby={message ? `${id}-message` : undefined} onchange={(event) => commit(event.currentTarget)} />
    {#if unit}<span class="unit">{unit}</span>{/if}
  </span>
</div>
{#if message}<p class="field-message" id="{id}-message" role="alert">{message}</p>{/if}
