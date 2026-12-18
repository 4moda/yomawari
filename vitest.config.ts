import { configDefaults, defineConfig } from "vitest/config";

// One `vitest run` at the root runs every workspace.
// E2E tests (packages/web/e2e, *.e2e.ts) are reserved for Playwright and never run here.
const exclude = [...configDefaults.exclude, "**/e2e/**", "**/*.e2e.ts"];

export default defineConfig({
  test: {
    reporters: process.env["YOMAWARI_CI_REPORTS"]
      ? ["default", ["junit", { includeConsoleOutput: false }], "json"]
      : ["default"],
    outputFile: {
      junit: "test-results/unit-tests.xml",
      json: "test-results/unit-tests.json",
    },
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.{ts,tsx}"],
      exclude: ["**/*.spec.{ts,tsx}", "**/*.d.ts"],
      reporter: ["text", "html", "json-summary", "lcov"],
      reportOnFailure: true,
    },
    projects: [
      { test: { name: "server", root: "packages/server", include: ["src/**/*.spec.ts"], exclude } },
      {
        test: {
          name: "domain",
          root: "packages/shared",
          include: ["src/domain/**/*.spec.ts"],
          exclude,
        },
      },
      {
        test: {
          name: "contracts",
          root: "packages/shared",
          include: ["src/contracts/**/*.spec.ts"],
          exclude,
        },
      },
      { test: { name: "specs", root: ".", include: ["docs/cloud/*.spec.ts"], exclude } },
      "packages/web", // packages/web/vite.config.ts
    ],
  },
});
