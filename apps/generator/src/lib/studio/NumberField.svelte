<script lang="ts">
  import { untrack } from "svelte";
  import { t } from "#lib/i18n/i18n.ts";
  import Alert from "#lib/studio/Alert.svelte";
  import type { LengthUnit } from "#lib/studio/studio.svelte.ts";

  const MM_PER_IN = 25.4;
  /** Pointer travel for one step of a drag, and the travel below which a press is a click: the platform template's numbers. */
  const PX_PER_STEP = 3;

  let {
    id,
    label,
    unit,
    display = "mm",
    revision = 0,
    value,
    min,
    max,
    step,
    onchange,
  }: {
    id: string;
    label: string;
    unit?: "mm" | "deg" | "%";
    /** The unit a length is shown and typed in. `value`, `min`, `max` and `step` stay in millimetres. */
    display?: LengthUnit;
    /** Changes when the settings are reset. */
    revision?: number;
    value: number;
    min: number;
    max: number;
    step: number;
    onchange: (value: number) => void;
  } = $props();

  const inches = $derived(unit === "mm" && display === "in");
  const suffix = $derived(unit === "mm" ? t(inches ? "unit.in" : "unit.mm") : unit === "deg" ? t("unit.deg") : unit === "%" ? t("unit.percent") : undefined);
  /** The decimal places of one step: 0 for 1, 1 for 0.1 or 0.5, 2 for 0.01. */
  const places = $derived(Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));
  const rounded = (number: number, decimals: number) => Number(number.toFixed(decimals));
  /** A held value as the field shows it. An inch is 25.4 steps of a millimetre, so inches get two more places. */
  const shown = (held: number) => (inches ? (held / MM_PER_IN).toFixed(places + 2) : String(rounded(held, 4)));

  /** What has been typed and not taken up: while it is set, the field shows it, with the reason, instead of the value in use. */
  let draft = $state<string>();
  let message = $state<string>();

  // A value that changes from outside (Reset, a drag, another unit) is the truth again: an entry left over from before goes, with its message.
  $effect(() => {
    void value;
    void revision;
    void inches;
    untrack(() => {
      draft = undefined;
      message = undefined;
    });
  });

  /** Takes a value up: whole numbers where the step is whole, inside the limits, and shown as what is now in use. */
  function use(held: number) {
    const next = Math.min(max, Math.max(min, step >= 1 ? Math.round(held) : held));
    draft = undefined;
    message = undefined;
    if (next !== value) onchange(next);
  }

  // One field per value. A number that cannot be used stays visible with the reason beside it, and changes nothing.
  function commit(text: string) {
    const typed = Number(text.trim().replace(",", "."));
    if (text.trim() === "" || !Number.isFinite(typed)) {
      message = t("number.invalid");
      return;
    }
    // Typed inches land on the millimetre grid the field steps in, so 0.118 in is 3 mm and not 2.9972.
    const held = inches ? rounded(typed * MM_PER_IN, places + 1) : typed;
    // The limits are shown rounded in inches; an entry that reads as the limit is the limit.
    const slack = inches ? (MM_PER_IN / 2) * 10 ** -(places + 2) : 0;
    if (held < min - slack || held > max + slack) message = t("number.range", { min: shown(min), max: shown(max) });
    else use(held);
  }

  /** Moves the value by steps, from the keyboard or a drag. Steps of a tenth are kept to one more place than the step has. */
  const nudged = (from: number, steps: number) => use(rounded(from + steps * step, places + 1));
  const scale = (event: KeyboardEvent | PointerEvent) => (event.shiftKey ? 10 : 1) * (event.altKey ? 0.1 : 1);

  function keydown(event: KeyboardEvent) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    // The native spinner is gone; the arrows step instead, ten times as far with Shift and a tenth with Alt.
    event.preventDefault();
    nudged(value, (event.key === "ArrowUp" ? 1 : -1) * scale(event));
  }

  // Dragging across the field changes the value, as in the platform's template: a press that moves
  // under 3 px is a click and starts typing; capturing the pointer keeps the drag when it leaves the rail.
  let drag: { x: number; from: number; moved: boolean } | undefined;
  function pointerdown(event: PointerEvent & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    if (event.button || document.activeElement === input) return; // Already typing: let the caret work.
    drag = { x: event.clientX, from: value, moved: false };
    event.preventDefault(); // A press starts a drag, it does not place a caret.
    try {
      input.setPointerCapture(event.pointerId);
    } catch {
      // No active pointer to capture (a synthetic event); `drag` carries the gesture.
    }
  }
  function pointermove(event: PointerEvent & { currentTarget: HTMLInputElement }) {
    if (!drag) return;
    let dx = event.clientX - drag.x;
    if (Math.abs(dx) < PX_PER_STEP && !drag.moved) return;
    drag.moved = true;
    if (getComputedStyle(event.currentTarget).direction === "rtl") dx = -dx;
    nudged(drag.from, Math.round(dx / PX_PER_STEP) * scale(event));
  }
  function pointerend(event: PointerEvent & { currentTarget: HTMLInputElement }) {
    if (!drag) return;
    const input = event.currentTarget;
    const { moved } = drag;
    drag = undefined;
    try {
      input.releasePointerCapture(event.pointerId);
    } catch {
      // Nothing was captured.
    }
    if (!moved && event.type === "pointerup") {
      input.focus();
      input.select();
    }
  }
</script>

<div class="field-row">
  <label for={id}>{label}</label>
  <span class="input-number">
    <input
      {id}
      value={draft ?? shown(value)}
      inputmode="decimal"
      autocomplete="off"
      data-drag
      aria-invalid={message ? "true" : undefined}
      aria-describedby={message ? `${id}-message` : undefined}
      oninput={(event) => (draft = event.currentTarget.value)}
      onchange={(event) => {
        commit(event.currentTarget.value);
        // An entry that was taken up shows as what is now in use. Written to the element directly: when
        // "90.4" rounds to the 90 already held, nothing the template reads has changed, so it would not redraw.
        if (draft === undefined) event.currentTarget.value = shown(value);
      }}
      onkeydown={keydown}
      onpointerdown={pointerdown}
      onpointermove={pointermove}
      onpointerup={pointerend}
      onpointercancel={pointerend}
    />
    {#if suffix}<span class="unit">{suffix}</span>{/if}
  </span>
</div>
{#if message}<Alert kind="error" id="{id}-message">{message}</Alert>{/if}
