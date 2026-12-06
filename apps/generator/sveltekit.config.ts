import adapter from "@sveltejs/adapter-static";
import type { Config } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

// SvelteKit 3 reads its options from the `sveltekit()` Vite plugin, not
// svelte.config.js.
export const kitConfig: Config = {
  preprocess: vitePreprocess(),
  adapter: adapter({ pages: "dist", assets: "dist", strict: true }),
  // Atomm serves the package from a path it chooses, so no URL may be root-relative.
  paths: { relative: true },
};
