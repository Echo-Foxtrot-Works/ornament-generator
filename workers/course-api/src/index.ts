import { handle, type Env } from "./handler.ts";

interface Bindings extends Env {
  /** Fetched courses, shared by every location. Optional so the Worker still runs without it. */
  COURSES?: KVNamespace;
}

export default {
  fetch(request: Request, env: Bindings, context: ExecutionContext): Promise<Response> {
    const cache = caches.default;
    const courses = env.COURSES;
    return handle(request, env, {
      fetch: (input, init) => fetch(input, init),
      cache: { match: (key) => cache.match(key), put: (key, response) => cache.put(key, response) },
      ...(courses ? { store: { get: (key) => courses.get(key), put: (key, value, ttlSeconds) => courses.put(key, value, { expirationTtl: ttlSeconds }) } } : {}),
      defer: (work) => context.waitUntil(work),
    });
  },
} satisfies ExportedHandler<Bindings>;
