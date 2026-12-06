import type { CancelSignal, DataIO } from "@ornaments/core";
import { t, type MessageKey } from "#lib/i18n/i18n.ts";

// Where the course API lives. Empty means same origin, which is the dev proxy;
// the Atomm package is served from Atomm's host, so its build must set this.
const API_ORIGIN = (import.meta.env.VITE_COURSE_API_URL as string | undefined) ?? "";

/** A request that has not answered by now is given up, so nothing loads forever. A cold course takes 3 to 9 s. */
const TIMEOUT_MS = 60_000;

// Answers are kept for the session: flipping between two courses, or back to a search, costs nothing.
// Only answers: a request that failed, timed out or was cancelled is asked again next time.
const answers = new Map<string, unknown>();

// The service answers in English; the studio words each kind of failure itself, in the person's language.
const STATUS_MESSAGES: Record<number, MessageKey> = { 400: "error.badSearch", 404: "error.notFound", 429: "error.tooMany", 502: "error.busy", 503: "error.busy" };

async function request(path: string, signal?: CancelSignal): Promise<unknown> {
  // A cancelled request's reason is never shown: whoever cancelled has stopped listening.
  const cancelled = () => new DOMException("Cancelled", "AbortError");
  if (signal?.aborted) throw cancelled();
  // One controller for both ways a request ends early: the caller cancels, or the time runs out.
  const controller = new AbortController();
  const caller = signal instanceof AbortSignal ? signal : undefined;
  const cancel = () => controller.abort();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  caller?.addEventListener("abort", cancel, { once: true });
  /** Why the request stopped, in words for the person. */
  const stopped = (fallback: MessageKey) => (signal?.aborted ? cancelled() : new Error(t(timedOut ? "error.timeout" : fallback)));
  try {
    let response: Response;
    try {
      response = await fetch(`${API_ORIGIN}${path}`, { headers: { accept: "application/json" }, signal: controller.signal });
    } catch {
      throw stopped("error.offline");
    }
    if (!response.ok) throw new Error(t(STATUS_MESSAGES[response.status] ?? "error.generic"));
    try {
      // The body is read under the same clock: headers can arrive long before the rest.
      return (await response.json()) as unknown;
    } catch {
      // A body that is not JSON (a proxy's error page, a cut-off reply) is a failure, not an answer to keep.
      throw stopped("error.generic");
    }
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener("abort", cancel);
  }
}

/** The studio's `DataIO`: the only route from a module to the network. */
export const io: DataIO = {
  async fetchJson(path, signal) {
    if (answers.has(path)) return answers.get(path);
    const answer = await request(path, signal);
    answers.set(path, answer);
    return answer;
  },
};
