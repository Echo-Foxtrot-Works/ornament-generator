// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ATOMM_SDK_URL } from "#lib/atomm/sdk.ts";
import type { ExportUpdate } from "#lib/atomm/atomm-bridge.ts";

type Handler = (value: AtommExportIntent) => Promise<AtommExportFile | AtommExportFile[]>;
const file = (filename: string): AtommExportFile => ({ filename, blob: new Blob(["x"]) });

/** A stand-in for the platform SDK that remembers the export handler it was given. */
function fakeSdk(on = vi.fn<(event: "export", handler: Handler) => void>()) {
  return { sdk: { lifecycle: { on } } as unknown as AtommSdk, on, handler: () => on.mock.calls.at(-1)![1] };
}

describe("Atomm bridge", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    delete window.atomm;
  });
  afterEach(() => vi.useRealTimers());
  const load = () => import("#lib/atomm/atomm-bridge.ts");

  it("registers once when the SDK is already there, and reports ready", async () => {
    const { sdk, on } = fakeSdk();
    window.atomm = sdk;
    const { connectAtomm } = await load();
    const ready = vi.fn();
    connectAtomm(() => file("a.svg"), ready);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(on).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledOnce();
  });

  it("keeps looking for an SDK that arrives late, or whose host is not ready yet", async () => {
    const script = document.createElement("script");
    script.src = ATOMM_SDK_URL;
    document.head.append(script);
    const { connectAtomm } = await load();
    const ready = vi.fn();
    const disconnect = connectAtomm(() => file("a.svg"), ready);
    // Nothing within the first window.
    await vi.advanceTimersByTimeAsync(6_000);
    expect(ready).not.toHaveBeenCalled();

    const { sdk, on } = fakeSdk(vi.fn<(event: "export", handler: Handler) => void>().mockImplementationOnce(() => { throw new Error("Host not ready"); }));
    window.atomm = sdk;
    script.dispatchEvent(new Event("load"));
    expect(on).toHaveBeenCalledOnce();
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(250);
    expect(on).toHaveBeenCalledTimes(2);
    expect(ready).toHaveBeenCalledOnce();

    disconnect();
    script.dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ready).toHaveBeenCalledOnce();
    script.remove();
  });

  it("answers the platform's export with what the studio builds, and says how it went", async () => {
    const { sdk, handler } = fakeSdk();
    window.atomm = sdk;
    const { connectAtomm } = await load();
    const updates: ExportUpdate[] = [];
    const source = vi.fn((intent: string) => (intent === "download" ? [file("a.svg"), file("b.svg")] : file("master.svg")));
    connectAtomm(source, () => undefined, (update) => updates.push(update));

    const opening = handler()({ intent: "openInStudio" });
    await vi.advanceTimersByTimeAsync(50);
    expect(await opening).toMatchObject({ filename: "master.svg" });
    const downloading = handler()({ intent: "download" });
    await vi.advanceTimersByTimeAsync(50);
    expect(await downloading).toHaveLength(2);
    expect(updates).toEqual([
      { phase: "preparing", intent: "openInStudio" },
      { phase: "ready", intent: "openInStudio", fileCount: 1 },
      { phase: "preparing", intent: "download" },
      { phase: "ready", intent: "download", fileCount: 2 },
    ]);
  });

  it("passes a failure on to the platform and to the studio", async () => {
    const { sdk, handler } = fakeSdk();
    window.atomm = sdk;
    const { connectAtomm } = await load();
    const updates: ExportUpdate[] = [];
    connectAtomm(() => { throw new Error("Nothing to export yet."); }, () => undefined, (update) => updates.push(update));
    const attempt = handler()({ intent: "download" }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(50);
    expect(await attempt).toMatchObject({ message: "Nothing to export yet." });
    expect(updates.at(-1)).toEqual({ phase: "error", intent: "download", message: "Nothing to export yet." });
  });

  it("uses the newest connection's source without registering twice, and refuses once disconnected", async () => {
    const { sdk, on, handler } = fakeSdk();
    window.atomm = sdk;
    const { connectAtomm } = await load();
    connectAtomm(() => file("old.svg"), () => undefined)();
    const disconnect = connectAtomm(() => file("new.svg"), () => undefined);
    expect(on).toHaveBeenCalledOnce();
    const exporting = handler()({ intent: "openInStudio" });
    await vi.advanceTimersByTimeAsync(50);
    expect(await exporting).toMatchObject({ filename: "new.svg" });

    disconnect();
    const refused = handler()({ intent: "openInStudio" }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(50);
    expect(await refused).toMatchObject({ message: "The studio is not ready to export yet." });
  });
});
