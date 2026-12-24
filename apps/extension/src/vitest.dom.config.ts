import { fileURLToPath } from "node:url";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// Page-reading code (the observation extractor and the executor's element lookup)
// depends on layout and computed styles, so it is tested in Chromium. Diagnostics use
// Chromium's IndexedDB and WebCrypto; the vault and session stores' `*.browser.test.ts`
// suites run their native transactions there too, the login fill rule reads Chromium's
// inputs, and the time helpers run on its own Temporal.
export default defineConfig({
  root: fileURLToPath(new URL("../../../", import.meta.url)),
  // Browser Mode suites share this root; separate caches keep one suite's optimized
  // dependencies from making the next suite re-optimize and reload its page.
  cacheDir: "node_modules/.vite/extension-dom",
  // As in a development build (apps/extension/wxt.config.ts).
  define: { PATEAT_DEBUG_STAYS_ON: "true" },
  // Pre-bundle up front; a mid-run optimization reloads the test page.
  optimizeDeps: { include: ["react", "react-dom", "react-dom/client", "valibot", "xstate"] },
  test: {
    // Vitest's default is 23315; the Browser Mode suites run side by side.
    api: { port: 63316 },
    include: [
      "apps/extension/src/{diagnostics,observation,page}/*.test.ts",
      "apps/extension/src/{connections,login,vault}/*.browser.test.ts",
      "apps/extension/src/time.test.ts",
    ],
    // Set by CI's `Suites` jobs; `mise run coverage:summary` reports the result.
    coverage: {
      enabled: Boolean(process.env["PATEAT_COVERAGE"]),
      include: ["apps/extension/src/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}", "**/*.d.ts", "**/__fixtures__/**", "**/vitest.*.ts"],
      reporter: ["json"],
      reportsDirectory: "coverage/extension-dom",
    },
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
