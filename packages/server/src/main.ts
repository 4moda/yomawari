import { createNodeHttpServer, mountInstalledWeb } from "./handler/local-http.handler";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { R2Z2_STATE_PATH } from "./infrastructure/activity/r2z2-state.repository";
import { UniverseFileRepository } from "./infrastructure/cartography/universe-file.repository";
import { createApiContainer, ESI_SCOPES, type AppAuth } from "./composition-root";
import { createLocalApp, openLocalFeed } from "./local-composition-root";
import { registerSqliteStorage } from "./composition/sqlite.registry";
import { loadAuthSettings } from "./infrastructure/identity/auth-settings.loader";
import { EveSsoClient } from "./infrastructure/identity/eve-sso.client";
import { openSqliteDatabase } from "./infrastructure/identity/sqlite-database.loader";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

// Local settings (EVE_SSO_*, ADR 0010) from the gitignored packages/server/.env, if there is one.
// Variables already set win. YOMAWARI_NO_ENV_FILE=1 skips the file (the E2E tests do).
const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (process.env["YOMAWARI_NO_ENV_FILE"] !== "1" && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const port = Number(process.env["PORT"] ?? 3000);
// Only this PC reaches the server, unless YOMAWARI_HOST names another address to listen on.
const hostname = process.env["YOMAWARI_HOST"] || "127.0.0.1";
// The committed universe file by default; UNIVERSE_PATH (when not empty) points to another one.
const universePath = process.env["UNIVERSE_PATH"] || resolve(repoRoot, "data/universe.json");
// The local database (ADR 0009): a relative YOMAWARI_DB_PATH is taken from the repository root,
// not the working folder (yarn runs the server in packages/server). ":memory:" keeps nothing on disk.
const dbSetting = process.env["YOMAWARI_DB_PATH"] || "var/yomawari.sqlite";
const dbPath = dbSetting === ":memory:" ? dbSetting : resolve(repoRoot, dbSetting);

const loadStart = performance.now();
const starMap = await new UniverseFileRepository(universePath).load().catch((cause: unknown) => {
  throw new Error(
    `Cannot load the universe file from ${universePath} (set UNIVERSE_PATH or run sde:import)`,
    { cause },
  );
});
console.log(
  `Star map (SDE build ${String(starMap.sdeVersion.buildNumber)}) loaded in ${String(Math.round(performance.now() - loadStart))} ms`,
);

const auth = loadAuthSettings(process.env);
const ordinaryLocalAccount = process.env["YOMAWARI_LOCAL_ACCOUNT_REGISTRATION"] === "1";
if (
  ordinaryLocalAccount &&
  (!["127.0.0.1", "::1"].includes(hostname) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(new URL(auth.webUrl).hostname) ||
    auth.sso === null)
) {
  throw new Error("Local multi-character setup needs loopback hosting and configured EVE SSO.");
}
const db = openSqliteDatabase(dbPath);
console.log(`Database: ${dbPath}`);
console.log(
  auth.sso === null
    ? "EVE SSO is not configured (set EVE_SSO_CLIENT_ID and EVE_SSO_CLIENT_SECRET): login is off"
    : `EVE SSO: callback ${auth.sso.callbackUrl}, scopes: ${ESI_SCOPES.join(" ")}`,
);

const options: AppAuth = {
  registerStorage: (container) => {
    registerSqliteStorage(container, db);
  },
  sso: auth.sso === null ? null : new EveSsoClient({ ...auth.sso, scopes: ESI_SCOPES }),
  webUrl: auth.webUrl,
  secureCookies: auth.secureCookies,
  version: process.env["YOMAWARI_VERSION"] || "dev",
  analyticsMeasurementId: process.env["YOMAWARI_GA_MEASUREMENT_ID"],
  adUnit: process.env["YOMAWARI_AD_UNIT"],
};
const container = createApiContainer({ load: () => Promise.resolve(starMap.graph) }, options);
// Collect only when enabled and the local store was safely opened (ADR 0014).
const { state: feedState, feed } = openLocalFeed(
  container,
  process.env["YOMAWARI_KILL_FEED"] === "off"
    ? null
    : process.env["YOMAWARI_KILL_FEED_DB_PATH"] || R2Z2_STATE_PATH,
);
const local = createLocalApp(container, {
  ...options,
  ...(ordinaryLocalAccount ? { ordinaryLocalAccount: true } : {}),
});
let stopping = false;
let feedTimer: ReturnType<typeof setTimeout> | undefined;
let runningFeed: Promise<void> | undefined;
if (feed !== null) {
  const poll = async () => {
    const delay = await feed.run();
    if (!stopping)
      feedTimer = setTimeout(() => {
        runningFeed = poll();
      }, delay);
  };
  runningFeed = poll();
}
const installedWeb = process.env["YOMAWARI_INSTALLED_WEB"];
if (installedWeb) mountInstalledWeb(local.app, installedWeb);
export const server = createNodeHttpServer(
  local.app,
  hostname,
  installedWeb ? `${hostname}:${String(port)}` : undefined,
);
local.attach(server);
server.listen(port, hostname, () => {
  const info = server.address();
  if (info === null || typeof info === "string") return;
  const host = info.family === "IPv6" ? `[${info.address}]` : info.address;
  console.log(`yomawari server listening on http://${host}:${String(info.port)}`);
});

function shutdown(): void {
  if (stopping) return;
  stopping = true;
  clearTimeout(feedTimer);
  local.close();
  server.close(() => {
    void (async () => {
      await runningFeed;
      feedState.close();
      db.close();
    })();
  });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
