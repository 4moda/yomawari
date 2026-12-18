import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { createKillmailObserved } from "@yomawari/shared/domain/activity/killmail-observed.event";
import { KILLMAIL_EVENTS_TOKEN, registerLocalFeed } from "../src/composition/local-feed.registry";
import { createNodeHttpServer } from "../src/handler/local-http.handler";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { type EveSso } from "../src/application/identity/eve-sso.port";
import { createApiContainer } from "../src/composition-root";
import { createLocalApp } from "../src/local-composition-root";
import { R2z2StateRepository } from "../src/infrastructure/activity/r2z2-state.repository";
import { registerSqliteStorage } from "../src/composition/sqlite.registry";
import { registerMemoryStorage } from "../src/composition/memory.registry";
import { UniverseFileRepository } from "../src/infrastructure/cartography/universe-file.repository";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";

// The actual login and callback validate state and set the session cookie. The fake provider
// redirects straight to the callback, and is only wired into this test server.
const webUrl = process.env["YOMAWARI_E2E_WEB_URL"] ?? "http://localhost:4173";
const callbackUrl = new URL("/api/auth/callback?code=test&state=test-state", webUrl);
const rosterEnabled = process.env["YOMAWARI_E2E_ACCOUNT_ROSTER"] === "1";
// This fixture exercises the real HTTP handler and storage with only local synthetic auth.
// Deny external Node fetch even when the map normally asks for public ESI data.
if (rosterEnabled || process.env["YOMAWARI_E2E_OFFLINE"] === "1") {
  globalThis.fetch = () =>
    Promise.reject(new Error("External requests disabled in roster fixture"));
}
let rosterAttempt = 0;
const sso: EveSso = {
  startLogin() {
    if (!rosterEnabled)
      return { url: callbackUrl.href, state: "test-state", codeVerifier: "test-verifier" };
    const attempt = ++rosterAttempt;
    const state = "test-state-" + String(attempt);
    const url = new URL(callbackUrl);
    url.searchParams.set("state", state);
    url.searchParams.set("code", attempt % 2 === 1 ? "test" : "second");
    return { url: url.href, state, codeVerifier: "test-verifier" };
  },
  exchangeCode(code, verifier) {
    const second = rosterEnabled && code === "second";
    if ((code !== "test" && !second) || verifier !== "test-verifier") {
      return Promise.reject(new Error("Invalid fake SSO grant"));
    }
    return Promise.resolve({
      characterId: toCharacterId(second ? 90000002 : 90000001),
      characterName: second ? "Second Pilot" : "Test Pilot",
      scopes: [],
      refreshToken: null,
    });
  },
  refresh: () => Promise.reject(new Error("The fake provider does not issue refresh tokens")),
  revoke: () => Promise.resolve(),
};

const data = new URL("../../../data/", import.meta.url);
const map = await new UniverseFileRepository(fileURLToPath(new URL("universe.json", data))).load();
const accountDb = rosterEnabled ? new DatabaseSync(":memory:") : null;
const registerStorage: typeof registerMemoryStorage = accountDb
  ? (container) => {
      registerSqliteStorage(container, accountDb);
    }
  : registerMemoryStorage;
const options = {
  registerStorage,
  sso,
  webUrl,
  secureCookies: false,
  ...(rosterEnabled ? { experimentalAccountRoster: true as const } : {}),
};
const container = createApiContainer(map, options);
const feedState = new R2z2StateRepository(":memory:");
registerLocalFeed(container, feedState);
const local = createLocalApp(container, options);

// Publish a synthetic kill through the real local WebSocket in browser tests.
local.app.post("/api/test/killmails/:sequence/:id", (ctx) => {
  const id = Number(ctx.req.param("id"));
  const sequence = Number(ctx.req.param("sequence"));
  const cursorParam = ctx.req.query("cursor");
  const cursor = cursorParam === undefined ? undefined : Number(cursorParam);
  const replay = ctx.req.query("replay") === "1";
  if (cursor !== undefined && (!Number.isSafeInteger(cursor) || cursor <= 0))
    return ctx.body(null, 400);
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(sequence) || sequence <= 0) {
    return ctx.body(null, 400);
  }
  const now = new Date();
  const victim = {
    characterId: 90000001,
    corporationId: 98000001,
    allianceId: null,
    shipTypeId: 587,
    shipGroupId: 25,
  };
  const kill = createKillmail({
    id,
    sequence,
    systemId: 30000142,
    occurredAt: now,
    totalValue: 1,
    victim,
    attackers: [{ ...victim, characterId: 90000002, corporationId: 98000002 }],
  });
  container.resolve(KILLMAIL_EVENTS_TOKEN).emit(
    "killmail.observed",
    createKillmailObserved(kill, now),
    { kill, sequence, publishedMs: now.getTime() },
    {
      killmail: {
        ...kill,
        sequence,
        ...(cursor === undefined ? {} : { cursor }),
        occurredAt: now.toISOString(),
        publishedAt: now.toISOString(),
      },
      names: { "90000002": "Stream Pilot " + String(sequence), "587": "Rifter" },
      tickers: {},
    },
    replay,
  );
  return ctx.body(null, 204);
});
const hostname = "127.0.0.1";
const server = createNodeHttpServer(local.app, hostname);
local.attach(server);
server.listen(Number(process.env["PORT"] ?? 3100), hostname);
function shutdown(): void {
  local.close();
  server.close(() => {
    feedState.close();
    accountDb?.close();
  });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
