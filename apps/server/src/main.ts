import { serve } from "@hono/node-server";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { UniverseFileRepository } from "./cartography/infrastructure/universe-file.repository";
import { createApp } from "./composition-root";
import { loadAuthSettings } from "./identity/infrastructure/auth-settings.loader";
import { EveSsoClient } from "./identity/infrastructure/eve-sso.client";
import { SqliteSessionRepository } from "./identity/infrastructure/session.repository";
import { SqliteSettingsRepository } from "./identity/infrastructure/settings.repository";
import { openSqliteDatabase } from "./identity/infrastructure/sqlite-database.loader";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

// Local settings (EVE_SSO_*, ADR 0010) from the gitignored apps/server/.env, if there is one.
// Variables already set win. YOMAWARI_NO_ENV_FILE=1 skips the file (the E2E tests do).
const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (process.env["YOMAWARI_NO_ENV_FILE"] !== "1" && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const port = Number(process.env["PORT"] ?? 3000);
// The committed universe file by default; UNIVERSE_PATH (when not empty) points to another one.
const universePath = process.env["UNIVERSE_PATH"] || resolve(repoRoot, "data/universe.json");
// The local database (ADR 0009): a relative YOMAWARI_DB_PATH is taken from the repository root,
// not the working folder (yarn runs the server in apps/server). ":memory:" keeps nothing on disk.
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
const db = openSqliteDatabase(dbPath);
console.log(`Database: ${dbPath}`);
console.log(
  auth.sso === null
    ? "EVE SSO is not configured (set EVE_SSO_CLIENT_ID and EVE_SSO_CLIENT_SECRET): login is off"
    : `EVE SSO: callback ${auth.sso.callbackUrl}, scopes: ${auth.sso.scopes.join(" ") || "none"}`,
);

// The process just ends on Ctrl+C; SQLite keeps the file consistent without a close.
const app = createApp(starMap, {
  sessions: new SqliteSessionRepository(db),
  settings: new SqliteSettingsRepository(db),
  sso: auth.sso === null ? null : new EveSsoClient(auth.sso),
  webUrl: auth.webUrl,
  secureCookies: auth.secureCookies,
});
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`yomawari server listening on http://localhost:${String(info.port)}`);
});
