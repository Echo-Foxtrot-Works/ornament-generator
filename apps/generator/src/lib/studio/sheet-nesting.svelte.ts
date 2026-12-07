import type { NestPlan, SheetJob } from "@ornaments/core";
import type { NestReply, NestRequest } from "#lib/studio/nest.worker.ts";

export type NestStatus = "idle" | "running" | "done" | "error";

/** A search gets this long for each part of a material, within these bounds: a set of 18 takes about twenty seconds. */
const BUDGET_MS = { perPart: 250, min: 1500, max: 8000 } as const;

export const nestBudgetMs = (job: SheetJob) => Math.min(BUDGET_MS.max, Math.max(BUDGET_MS.min, job.parts.length * BUDGET_MS.perPart));

const startWorker = () => new Worker(new URL("./nest.worker.ts", import.meta.url), { type: "module" });

/**
 * The nesting search for the set's sheets, and what it has found.
 *
 * The plans are kept as they arrive, one per material, and handed to
 * `materialSheets` with the set. That function uses a plan only for the
 * pieces and the stock it was made for, so nothing here needs to know when
 * the set changes: an outdated plan is simply not used, and the sheets fall
 * back to bounding boxes until the person nests again.
 *
 * sparrow cannot be interrupted inside a call, so stopping ends the worker.
 * Every plan already received is a complete layout and stays.
 */
export class SheetNesting {
  status = $state<NestStatus>("idle");
  /** Best plan so far for each material searched. Replaced whole, never edited. */
  plans = $state.raw<NestPlan[]>([]);
  /** Which material is being searched, 1-based, and how many there are. */
  current = $state(0);
  total = $state(0);
  /** The WebAssembly engine could not start here, so the search could only confirm the bounding boxes. */
  fallback = $state(false);

  #worker: Worker | undefined;
  #id = 0;

  constructor(private readonly create: () => Worker = startWorker) {}

  start(jobs: readonly SheetJob[]): void {
    this.#end();
    this.plans = [];
    this.fallback = false;
    this.current = jobs.length ? 1 : 0;
    this.total = jobs.length;
    if (!jobs.length) {
      this.status = "idle";
      return;
    }
    const id = ++this.#id;
    // By job, so a material's later, better plan takes the place of its earlier one.
    const found: NestPlan[] = [];
    try {
      const worker = this.create();
      this.#worker = worker;
      worker.onmessage = (event: MessageEvent<NestReply>) => {
        const reply = event.data;
        if (reply.id !== id || this.#worker !== worker) return;
        if ("plan" in reply) {
          found[reply.job] = reply.plan;
          this.plans = found.filter((plan) => plan !== undefined);
          this.current = Math.min(this.total, reply.plan.final ? reply.job + 2 : reply.job + 1);
        } else if ("fallback" in reply) this.fallback = true;
        else if ("done" in reply) this.#finish("done");
        else this.#finish("error");
      };
      worker.onerror = () => this.#finish("error");
      worker.onmessageerror = () => this.#finish("error");
      this.status = "running";
      // A snapshot: the worker is posted plain data, never the studio's reactive state.
      worker.postMessage({ id, jobs: jobs.map((job) => ({ ...job, budgetMs: nestBudgetMs(job) })) } satisfies NestRequest);
    } catch {
      // No workers here, or the host page forbids this one.
      this.#finish("error");
    }
  }

  /** Ends the search and keeps the best layout found for each material so far. */
  stop(): void {
    if (this.status !== "running") return;
    this.#finish(this.plans.length ? "done" : "idle");
  }

  dispose(): void {
    this.#end();
  }

  #finish(status: NestStatus): void {
    this.#end();
    this.status = status;
  }

  #end(): void {
    this.#worker?.terminate();
    this.#worker = undefined;
  }
}
