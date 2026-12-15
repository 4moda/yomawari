import { configDefaults, defineConfig } from "vitest/config";

// One `vitest run` at the root runs every workspace.
// E2E tests (apps/web/e2e, *.e2e.ts) are reserved for Playwright and never run here.
const exclude = [...configDefaults.exclude, "**/e2e/**", "**/*.e2e.ts"];

export default defineConfig({
  test: {
    projects: [
      { test: { name: "server", root: "apps/server", include: ["src/**/*.spec.ts"], exclude } },
      { test: { name: "domain", root: "packages/domain", include: ["src/**/*.spec.ts"], exclude } },
      { test: { name: "shared", root: "packages/shared", include: ["src/**/*.spec.ts"], exclude } },
      { test: { name: "specs", root: ".", include: ["docs/cloud/*.spec.ts"], exclude } },
      "apps/web", // apps/web/vite.config.ts
    ],
  },
});
