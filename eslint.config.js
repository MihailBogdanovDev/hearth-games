// Flat ESLint config. Lint is a merge gate (docs/08 §CI). Keep it lean: catch real bugs
// (undeclared names, unreachable code), not style — style is "match the surrounding code".
import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules/**", "relay/node_modules/**", "relay/public/**", "relay/.wrangler/**", "platform/client/vendor/**", "dist/**", "build/**", "desktop/app/**", "desktop/dist/**", "desktop/node_modules/**"] },

  js.configs.recommended,

  // Default: Node-side code (servers, platform, scripts, tests, shared).
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node },
    },
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-undef": "error",
    },
  },

  // Browser-side code: game renderers + control schemes run in the phone / big-screen page.
  {
    files: ["games/*/screen/**/*.js", "games/*/controls.js", "platform/client/screen/**/*.js"],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },

  // The controller's network-only service worker (browser worker scope).
  {
    files: ["platform/client/controller/sw.js"],
    languageOptions: { globals: { ...globals.serviceworker } },
  },

  // The browser tab host (docs/38): module worker + page side.
  {
    files: ["platform/web/**/*.js"],
    languageOptions: { globals: { ...globals.browser, ...globals.worker } },
  },

  // Cloudflare Worker (relay/): service-worker-like runtime, not Node. Its tests run in Node and keep the default.
  {
    files: ["relay/src/**/*.js"],
    languageOptions: {
      globals: { ...globals.serviceworker, WebSocketPair: "readonly", caches: "readonly" },
    },
  },
];
