import js from "@eslint/js";
import svelte from "eslint-plugin-svelte";
import globals from "globals";
import tseslint from "typescript-eslint";

// Workspace packages are consumed by name. Reaching into another package's
// src/ bypasses its exports map and hides the dependency graph. The second
// group catches the same thing written from inside packages/, where the path
// to a sibling never contains the word "packages".
const BY_NAME = {
  group: ["**/packages/*/src/**", "**/packages/*/src", "**/core/src/**", "**/core/src", "**/module-*/src/**", "**/module-*/src"],
  message: "Import workspace packages by name (@ornaments/core, @ornaments/module-golf), not by path.",
};

// Core and the ornament modules are pure geometry: they run in the page, in a
// Web Worker and in Node tests alike. Anything that needs the DOM, a framework,
// an archive library or the network belongs in the app, and reaches a module
// only through the DataIO it is handed.
const NOT_IN_PACKAGES = {
  group: ["svelte", "svelte/*", "#lib/*", "$lib/*", "$app/*", "three", "three/*", "fflate", "cloudflare:*", "@ornaments/generator", "@ornaments/course-api", "@ornaments/nest-wasm", "@ornaments/nest-wasm/*"],
  message: "Packages stay free of UI, platform, rendering and archive imports.",
};
// `globalThis` is here because `globalThis.fetch` is how the rule on `fetch` would otherwise be walked round.
const NOT_GLOBAL_IN_PACKAGES = ["window", "document", "navigator", "location", "self", "globalThis", "localStorage", "sessionStorage", "indexedDB", "fetch", "XMLHttpRequest", "WebSocket", "EventSource"];
const NO_MODULES = { group: ["@ornaments/module-*"], message: "Core never imports a module, and a module never imports another: the app is where they meet." };
const ONLY_GEOMETRY = { name: "clipper-lib", message: "Only packages/core/src/geometry talks to Clipper. Use its helpers." };

// Inside the generator, a file's place is visible in every import that reaches it.
const BY_ALIAS = { group: ["../*", "../**"], message: "Import across folders as #lib/<folder>/<file>.ts; relative imports are for siblings only." };
const ONLY_SCENE = { group: ["three", "three/*"], message: "Only lib/studio/scene3d.ts imports three.js, so it stays in its own lazily loaded chunk." };
// The engine is WebAssembly and blocks while it searches: it belongs to the worker, and must not ride along with the page.
const ONLY_NEST_WORKER = { group: ["@ornaments/nest-wasm", "@ornaments/nest-wasm/*"], message: "Only lib/studio/nest.worker.ts imports the nesting engine. Start a search through sheet-nesting.svelte.ts." };

export default tseslint.config(
  {
    ignores: ["**/.svelte-kit/**", "**/.wrangler/**", "**/coverage/**", "**/dist/**", "**/node_modules/**", ".claude/worktrees/**", "packages/nest-wasm/pkg/**", "packages/nest-wasm/target/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...svelte.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    files: ["**/*.mjs", "**/*.config.js"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["**/*.ts", "**/*.mjs", "**/*.svelte"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [BY_NAME] }],
    },
  },
  {
    files: ["packages/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: [ONLY_GEOMETRY], patterns: [BY_NAME, NOT_IN_PACKAGES, NO_MODULES] }],
      "no-restricted-globals": ["error", ...NOT_GLOBAL_IN_PACKAGES],
    },
  },
  {
    // The one place Clipper is used.
    files: ["packages/core/src/geometry/**/*.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [BY_NAME, NOT_IN_PACKAGES, NO_MODULES] }] },
  },
  {
    // A module is built on core, and tested through it.
    files: ["packages/module-*/**/*.ts"],
    rules: { "no-restricted-imports": ["error", { paths: [ONLY_GEOMETRY], patterns: [BY_NAME, NOT_IN_PACKAGES, NO_MODULES] }] },
  },
  {
    files: ["apps/generator/src/**/*.ts", "apps/generator/src/**/*.svelte"],
    rules: {
      "no-restricted-imports": ["error", { paths: [ONLY_GEOMETRY], patterns: [BY_NAME, BY_ALIAS, ONLY_SCENE, ONLY_NEST_WORKER] }],
      // The studio reaches the network in one place, which is what lets a module's DataIO be the only way out.
      "no-restricted-globals": ["error", { name: "fetch", message: "Only lib/studio/io.ts calls fetch. Go through the DataIO it exports." }],
    },
  },
  {
    files: ["apps/generator/src/lib/studio/scene3d.ts"],
    rules: { "no-restricted-imports": ["error", { paths: [ONLY_GEOMETRY], patterns: [BY_NAME, BY_ALIAS, ONLY_NEST_WORKER] }] },
  },
  {
    files: ["apps/generator/src/lib/studio/nest.worker.ts"],
    rules: { "no-restricted-imports": ["error", { paths: [ONLY_GEOMETRY], patterns: [BY_NAME, BY_ALIAS, ONLY_SCENE] }] },
  },
  {
    files: ["apps/generator/src/lib/studio/io.ts"],
    rules: { "no-restricted-globals": "off" },
  },
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
);
