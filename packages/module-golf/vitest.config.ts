import { defineConfig } from "vitest/config";

export default defineConfig({
  // Several tests here build every hole of whole courses on every frame shape: two to six seconds each on a
  // laptop, and more than vitest's default five on a CI runner.
  test: { include: ["src/**/*.test.ts"], setupFiles: ["../../vitest.setup.mjs"], testTimeout: 60_000 },
});
