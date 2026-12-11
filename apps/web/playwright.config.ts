import { defineConfig, devices } from "@playwright/test";

// E2E tests against the real stack: the API server and the built web page, served by Vite's preview
// server (which proxies /api like the dev server). The build, not the dev server, because the
// build writes files that the dev server lacks (licenses.txt, ADR 0011).
// Both run on their own ports (API :3100, web :4173), never the dev ones (:3000, :5173), and are
// always started fresh: the tests work while dev servers run, and never use one by mistake.
const API_PORT = 3100;
const WEB_PORT = 4173;
const WEB_URL = `http://localhost:${String(WEB_PORT)}`;
// Run from the root with `yarn e2e`; refresh screenshots with `yarn e2e:update`.
export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  forbidOnly: !!process.env["CI"],
  reporter: process.env["CI"] ? "github" : "list",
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
      command: "yarn workspace @yomawari/server start",
      url: `http://localhost:${String(API_PORT)}/api/health`,
      reuseExistingServer: false,
      // No EVE SSO (no apps/server/.env, and empty values over any set in the OS), so the tests
      // never reach CCP; no killmail feed, so none reach zKillboard's; and its own database (relative to the repository root), apart from the
      // dev one. The callback URL only gives the web's origin, for the server's origin check.
      env: {
        PORT: String(API_PORT),
        YOMAWARI_NO_ENV_FILE: "1",
        YOMAWARI_KILL_FEED: "off",
        EVE_SSO_CLIENT_ID: "",
        EVE_SSO_CLIENT_SECRET: "",
        EVE_SSO_CALLBACK_URL: `${WEB_URL}/api/auth/callback`,
        YOMAWARI_DB_PATH: "var/e2e/yomawari.sqlite",
      },
    },
    {
      command: `yarn build && yarn preview --port ${String(WEB_PORT)} --strictPort`,
      url: WEB_URL,
      reuseExistingServer: false,
      // The preview's /api proxy goes to the E2E API server (vite.config.ts).
      env: { YOMAWARI_API_URL: `http://localhost:${String(API_PORT)}` },
    },
  ],
});
