import { ATOMM_SDK_URL } from "#lib/atomm/sdk.ts";
import { t } from "#lib/i18n/i18n.ts";

export type ExportIntent = AtommExportIntent["intent"];

/** Builds what the platform asked for: one file to open in Studio, or the files of a download. */
export type ExportSource = (intent: ExportIntent) => AtommExportFile | AtommExportFile[] | Promise<AtommExportFile | AtommExportFile[]>;

export type ExportUpdate =
  | { phase: "preparing"; intent: ExportIntent }
  | { phase: "ready"; intent: ExportIntent; fileCount: number }
  | { phase: "error"; intent: ExportIntent; message: string };

let currentSource: ExportSource | undefined;
let currentUpdate: ((update: ExportUpdate) => void) | undefined;
// The export handler is registered once per SDK object and reads the
// module-level source, so reconnecting swaps the source without stacking handlers.
const registeredSdks = new WeakSet<AtommSdk>();

async function exportFromAtomm({ intent }: AtommExportIntent): Promise<AtommExportFile | AtommExportFile[]> {
  currentUpdate?.({ phase: "preparing", intent });
  // Let the status paint before building files occupies the main thread.
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  try {
    const source = currentSource;
    if (!source) throw new Error(t("export.notReady"));
    const output = await source(intent);
    if (currentSource !== source) throw new Error(t("export.notReady"));
    currentUpdate?.({ phase: "ready", intent, fileCount: Array.isArray(output) ? output.length : 1 });
    return output;
  } catch (error) {
    currentUpdate?.({ phase: "error", intent, message: error instanceof Error ? error.message : t("export.failed") });
    throw error;
  }
}

/**
 * Hands the platform's Export button to the studio. The SDK script loads
 * asynchronously and its host may not be ready when it first appears, so this
 * keeps looking for a few seconds, and again when the script's load event fires.
 * Returns a function that disconnects.
 */
export function connectAtomm(source: ExportSource, onReady: () => void, onUpdate: (update: ExportUpdate) => void = () => undefined): () => void {
  currentSource = source;
  currentUpdate = onUpdate;
  let connectedSdk: AtommSdk | undefined;
  const setup = () => {
    const sdk = window.atomm;
    if (!sdk) return;
    if (!registeredSdks.has(sdk)) {
      try {
        sdk.lifecycle.on("export", exportFromAtomm);
      } catch {
        return; // The SDK can appear before its host is ready. The next look retries.
      }
      registeredSdks.add(sdk);
    }
    if (sdk !== connectedSdk) {
      connectedSdk = sdk;
      onReady();
    }
  };
  let interval: number | undefined;
  let timeout: number | undefined;
  const stopLooking = () => {
    window.clearInterval(interval);
    window.clearTimeout(timeout);
  };
  const look = () => {
    stopLooking();
    setup();
    interval = window.setInterval(setup, 250);
    timeout = window.setTimeout(stopLooking, 5_000);
  };
  const script = document.querySelector<HTMLScriptElement>(`script[src="${ATOMM_SDK_URL}"]`);
  script?.addEventListener("load", look);
  look();
  return () => {
    stopLooking();
    script?.removeEventListener("load", look);
    // Fail closed: a handler left on a surviving SDK refuses to export until a new connection gives it a source.
    if (currentSource === source) {
      currentSource = undefined;
      currentUpdate = undefined;
    }
  };
}
