import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";
import { kitConfig } from "./sveltekit.config.ts";

// `atomm` builds the package uploaded to the platform: it loads the Atomm SDK
// and, later, drops anything the embedded studio does not show.
const siteEnvironment = process.env.VITE_SITE_ENV ?? "development";
if (!["production", "development", "atomm"].includes(siteEnvironment)) throw new Error("VITE_SITE_ENV must be production, development, or atomm.");

export default defineConfig({
  plugins: [sveltekit(kitConfig)],
  define: { "import.meta.env.VITE_SITE_ENV": JSON.stringify(siteEnvironment) },
  // 5273 is TopoStack's dev port; stay clear of it so both can run.
  // 8787 is TopoStack's API port; stay clear of that too.
  // In development the course API is the Worker on its own port (`npm run dev:api`); the studio calls it same-origin.
  server: { port: 5283, strictPort: true, proxy: { "/v1": "http://localhost:8797" } },
  build: { target: "es2022", sourcemap: false },
});
