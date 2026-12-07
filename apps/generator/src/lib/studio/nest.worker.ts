import { planSheets, rectangleEngine, type NestPlan, type SheetJob, type StripEngine } from "@ornaments/core";
import { loadNestEngine } from "@ornaments/nest-wasm";
import wasmUrl from "@ornaments/nest-wasm/wasm?url";

/**
 * Sheet nesting runs here: sparrow blocks for its whole time budget, which
 * would freeze the studio on the main thread. The engine is fetched only when
 * the first search arrives. Where WebAssembly cannot start (a host page whose
 * policy forbids compiling it) the bounding-box packer stands in, and the
 * reply says so.
 *
 * One request is the whole set: a job per material, searched one after the
 * other. Every improved plan is posted as it is found, and each is a complete
 * layout, so the studio can stop the search by ending the worker and keep
 * what it has.
 */
export interface NestRequest {
  id: number;
  jobs: (SheetJob & { budgetMs: number })[];
}

export type NestReply =
  | { id: number; plan: NestPlan; job: number }
  /** The WebAssembly engine could not start. */
  | { id: number; fallback: true }
  | { id: number; done: true }
  | { id: number; error: string };

let loading: Promise<{ engine: StripEngine; fallback: boolean }> | undefined;

function loadEngine() {
  loading ??= loadNestEngine(wasmUrl).then(
    (nest) => ({ engine: { name: "sparrow", info: nest.info, pack: (job) => nest.pack(job) } satisfies StripEngine, fallback: false }),
    () => ({ engine: rectangleEngine, fallback: true }),
  );
  return loading;
}

const reply = (message: NestReply) => self.postMessage(message);

self.onmessage = (event: MessageEvent<NestRequest>) => {
  void search(event.data);
};

async function search({ id, jobs }: NestRequest): Promise<void> {
  try {
    const { engine, fallback } = await loadEngine();
    if (fallback) reply({ id, fallback: true });
    for (const [index, job] of jobs.entries()) {
      const plan = await planSheets(job.parts, job.settings, { engine, budgetMs: job.budgetMs, scope: job.material, onPlan: (draft) => reply({ id, plan: draft, job: index }) });
      reply({ id, plan, job: index });
    }
    reply({ id, done: true });
  } catch (error) {
    reply({ id, error: error instanceof Error ? error.message : String(error) });
  }
}
