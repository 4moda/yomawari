import { defineConfig, devices } from "@playwright/test";

// E2E tests against the real stack: the API server and the Vite dev server (which proxies /api).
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
    },
    {
      command: "yarn dev --strictPort",
      url: "http://localhost:5173",
      reuseExistingServer: !process.env["CI"],
    },
  ],
});
