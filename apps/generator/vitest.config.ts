import { defineConfig } from "vitest/config";

// Unit tests for the app's plain TypeScript. They do not load SvelteKit; a
// test that needs a DOM opts in with `// @vitest-environment jsdom`.
export default defineConfig({
  test: { include: ["src/**/*.test.ts"], setupFiles: ["../../vitest.setup.mjs"] },
});
