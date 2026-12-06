import js from "@eslint/js";
import svelte from "eslint-plugin-svelte";
import globals from "globals";
import tseslint from "typescript-eslint";

// Workspace packages are consumed by name. Reaching into another package's
// src/ bypasses its exports map and hides the dependency graph.
const BY_NAME = {
  group: ["**/packages/*/src/**", "**/packages/*/src"],
  message: "Import workspace packages by name (@ornaments/core, @ornaments/module-golf), not by path.",
};

export default tseslint.config(
  {
    ignores: ["**/.svelte-kit/**", "**/.wrangler/**", "**/coverage/**", "**/dist/**", "**/node_modules/**", ".claude/worktrees/**"],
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
    // Core and the ornament modules are pure geometry: they run in the page,
    // in a Web Worker and in Node tests alike. Anything that needs the DOM, a
    // framework or the network belongs in the app and reaches a module only
    // through the DataIO it is handed.
    files: ["packages/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          BY_NAME,
          { group: ["svelte", "svelte/*", "#lib/*", "$lib/*", "$app/*", "three", "three/*", "cloudflare:*"], message: "Packages stay free of UI, platform and rendering imports." },
        ],
      }],
      "no-restricted-globals": ["error", "window", "document", "localStorage", "indexedDB", "fetch"],
    },
  },
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
);
