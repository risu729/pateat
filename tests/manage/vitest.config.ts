import { fileURLToPath } from "node:url";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL("../../", import.meta.url)),
  // Browser Mode suites share this root; separate caches keep one suite's optimized
  // dependencies from making the next suite re-optimize and reload its page.
  cacheDir: "node_modules/.vite/manage",
  oxc: { jsx: { runtime: "automatic" } },
  define: { PATEAT_BUILD_REVISION: JSON.stringify("test-revision") },
  test: {
    // Vitest's default is 63315; the Browser Mode suites run side by side.
    api: { port: 63317 },
    include: ["tests/manage/*.test.tsx"],
    fileParallelism: false,
    // Set by CI's `Suites` jobs; `mise run coverage:summary` reports the result.
    coverage: {
      enabled: Boolean(process.env["PATEAT_COVERAGE"]),
      include: ["services/api/web/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}", "**/*.d.ts", "**/__fixtures__/**", "**/vitest.*.ts"],
      reporter: ["json"],
      reportsDirectory: "coverage/manage",
    },
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
