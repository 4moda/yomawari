import { defineConfig, devices } from "@playwright/test";

// E2E tests against the real stack: the API server and the built web page, served by Vite's preview
// server (which proxies /api like the dev server). The build, not the dev server, because the
// build writes files that the dev server lacks (licenses.txt, ADR 0011).
// Both run on their own ports (API :3100, web :4173), never the dev ones (:3000, :5173), and are
// always started fresh: the tests work while dev servers run, and never use one by mistake.
const API_PORT = Number(process.env["YOMAWARI_E2E_API_PORT"] ?? 3100);
const WEB_PORT = Number(process.env["YOMAWARI_E2E_WEB_PORT"] ?? 4173);
const SWITCH_FIXTURE = process.env["YOMAWARI_E2E_ACCOUNT_SWITCH"] === "1";
const cloud = process.env["YOMAWARI_E2E_CLOUD"] === "1";
const WEB_URL = `http://localhost:${String(WEB_PORT)}`;
// Run from the root with `yarn e2e`; refresh screenshots with `yarn e2e:update`.
export default defineConfig({
  testDir: "e2e",
  testMatch: cloud ? "cloud.e2e.ts" : "*.e2e.ts",
  testIgnore: cloud ? [] : ["cloud.e2e.ts"],
  forbidOnly: !!process.env["CI"],
  reporter: process.env["CI"]
    ? [["github"], ["html", { open: "never" }], ["junit", { outputFile: "test-results/e2e.xml" }]]
    : "list",
  // Baselines are committed. The platform suffix stays because fonts differ between Windows and Linux.
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}{-projectName}{-platform}{ext}",
  use: {
    baseURL: WEB_URL,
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
      command: "yarn workspace @yomawari/server exec tsx test/main.ts",
      url: `http://localhost:${String(API_PORT)}${SWITCH_FIXTURE ? "/api/v1/sessions/current" : "/api/health"}`,
      reuseExistingServer: false,
      env: {
        PORT: String(API_PORT),
        YOMAWARI_E2E_WEB_URL: cloud ? WEB_URL + "/map" : WEB_URL,
        // Not a real one: the test that allows the statistics answers Google's address itself.
        YOMAWARI_GA_MEASUREMENT_ID: cloud ? "G-TEST" : "",
        YOMAWARI_AD_UNIT: cloud ? "ca-pub-1/2" : "",
      },
    },
    {
      command: `yarn ${cloud ? "build" : "build:desktop"} && yarn preview --port ${String(WEB_PORT)} --strictPort`,
      url: WEB_URL,
      reuseExistingServer: false,
      // The preview's /api and /killmails proxies go to the E2E API server (vite.config.ts).
      env: { YOMAWARI_API_URL: `http://localhost:${String(API_PORT)}` },
    },
  ],
});
