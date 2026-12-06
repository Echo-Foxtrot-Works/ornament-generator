import type { DataIO } from "@ornaments/core";
import { t, type MessageKey } from "#lib/i18n/i18n.ts";

// Where the course API lives. Empty means same origin, which is the dev proxy;
// the Atomm package is served from Atomm's host, so its build must set this.
const API_ORIGIN = (import.meta.env.VITE_COURSE_API_URL as string | undefined) ?? "";

// Answers are kept for the session: flipping between two courses, or back to a search, costs nothing.
const answers = new Map<string, Promise<unknown>>();

// The service answers in English; the studio words each kind of failure itself, in the person's language.
const STATUS_MESSAGES: Record<number, MessageKey> = { 400: "error.badSearch", 404: "error.notFound", 429: "error.tooMany", 502: "error.busy", 503: "error.busy" };

async function request(path: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${API_ORIGIN}${path}`, { headers: { accept: "application/json" } });
  } catch {
    throw new Error(t("error.offline"));
  }
  if (!response.ok) throw new Error(t(STATUS_MESSAGES[response.status] ?? "error.generic"));
  return response.json().catch(() => undefined);
}

/** The studio's `DataIO`: the only route from a module to the network. */
export const io: DataIO = {
  fetchJson(path) {
    let answer = answers.get(path);
    if (!answer) {
      answer = request(path);
      answers.set(path, answer);
      // A failure is not an answer: let the next attempt ask again.
      answer.catch(() => answers.delete(path));
    }
    return answer;
  },
};
