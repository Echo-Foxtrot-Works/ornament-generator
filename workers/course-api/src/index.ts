import { handle, type Env } from "./handler.ts";

export default {
  fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    const cache = caches.default;
    return handle(request, env, {
      fetch: (input, init) => fetch(input, init),
      cache: { match: (key) => cache.match(key), put: (key, response) => cache.put(key, response) },
      defer: (work) => context.waitUntil(work),
    });
  },
} satisfies ExportedHandler<Env>;
