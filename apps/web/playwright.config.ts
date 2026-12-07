import { defineConfig, devices } from "@playwright/test";

// E2E tests against the real stack: the API server and the built web page, served by Vite's preview
// server (which proxies /api like the dev server). The build, not the dev server, because the
// build writes files that the dev server lacks (licenses.txt, ADR 0011).
// Run from the root with `yarn e2e`; refresh screenshots with `yarn e2e:update`.
export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  forbidOnly: !!process.env["CI"],
  reporter: process.env["CI"] ? "github" : "list",
  // Baselines are committed. The platform suffix stays because fonts differ between Windows and Linux.
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}{-projectName}{-platform}{ext}",
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
  },
  expect: {
    toHaveScreenshot: { animations: "disabled", caret: "hide" },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 720 } },
    },
  ],
  webServer: [
    {
      command: "yarn workspace @yomawari/server start",
      url: "http://localhost:3000/api/health",
      reuseExistingServer: !process.env["CI"],
      // No EVE SSO (no apps/server/.env, and empty values over any set in the OS), so the tests
      // never reach CCP; and its own database (relative to the repository root), apart from the
      // dev one. Without CI=1, a dev server already on :3000 is reused instead, with its settings.
      env: {
        YOMAWARI_NO_ENV_FILE: "1",
        EVE_SSO_CLIENT_ID: "",
        EVE_SSO_CLIENT_SECRET: "",
        YOMAWARI_DB_PATH: "var/e2e/yomawari.sqlite",
      },
    },
    {
      command: "yarn build && yarn preview --port 5173 --strictPort",
      url: "http://localhost:5173",
      reuseExistingServer: !process.env["CI"],
    },
  ],
});
