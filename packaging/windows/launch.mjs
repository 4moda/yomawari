import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const [mode, dataRoot, testPort] = process.argv.slice(2);
const smoke =
  mode === "--smoke" && isAbsolute(dataRoot ?? "") && /^43[0-9]{2,3}$/.test(testPort ?? "");
const manualBrowser = mode === "--no-browser" && process.argv.length === 3;
if (process.argv.length !== 2 && !smoke && !manualBrowser)
  throw new Error("Invalid launch arguments.");
const appRoot = fileURLToPath(new URL("./", import.meta.url));
if (!smoke && !isAbsolute(process.env.LOCALAPPDATA ?? "")) {
  throw new Error("Windows local app data directory is unavailable.");
}
const profile = smoke ? dataRoot : join(process.env.LOCALAPPDATA, "yomawari");
mkdirSync(profile, { recursive: true });
const config = join(profile, "local.env");
if (!existsSync(config)) copyFileSync(join(appRoot, "local.env.example"), config);
process.loadEnvFile(config);
const port = smoke ? testPort : "43100";
const url = `http://127.0.0.1:${port}`;
Object.assign(process.env, {
  PORT: port,
  YOMAWARI_HOST: "127.0.0.1",
  YOMAWARI_NO_ENV_FILE: "1",
  YOMAWARI_INSTALLED_WEB: join(appRoot, "web"),
  YOMAWARI_DB_PATH: join(profile, "yomawari.sqlite"),
  YOMAWARI_KILL_FEED_DB_PATH: join(profile, "r2z2-feed.sqlite"),
  UNIVERSE_PATH: join(appRoot, "web", "data", "universe.json"),
  EVE_SSO_CALLBACK_URL: url + "/api/auth/callback",
  YOMAWARI_VERSION: readFileSync(join(appRoot, "version.txt"), "utf8").trim(),
});
if (smoke) {
  process.env.EVE_SSO_CLIENT_ID = "installer-smoke-only";
  process.env.EVE_SSO_CLIENT_SECRET = "installer-smoke-only";
  process.env.YOMAWARI_KILL_FEED = "off";
}
const { server } = await import("./server.mjs");
if (!smoke) {
  console.log(`Open ${url} in Chrome or Edge. Keep this window open; Ctrl+C stops yomawari.`);
  console.log(`Local configuration: ${config}`);
  const openBrowser = () => {
    execFile(join(process.env.SystemRoot ?? "C:\\Windows", "explorer.exe"), [url], () => {
      // If the browser does not open, the URL above is still available.
    });
  };
  if (!manualBrowser) {
    if (server.listening) openBrowser();
    else server.once("listening", openBrowser);
  }
}
