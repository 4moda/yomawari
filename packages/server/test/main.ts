import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { createKillmailObserved } from "@yomawari/shared/domain/activity/killmail-observed.event";
import { KILLMAIL_EVENTS_TOKEN, registerLocalFeed } from "../src/composition/local-feed.registry";
import { createNodeHttpServer } from "../src/handler/local-http.handler";
import { fileURLToPath } from "node:url";
import { type EveSso } from "../src/application/identity/eve-sso.port";
import { createApiContainer } from "../src/composition-root";
import { createLocalApp } from "../src/local-composition-root";
import { R2z2StateRepository } from "../src/infrastructure/activity/r2z2-state.repository";
import { registerMemoryStorage } from "../src/composition/memory.registry";
import { UniverseFileRepository } from "../src/infrastructure/cartography/universe-file.repository";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";

// The actual login and callback validate state and set the session cookie. The fake provider
// redirects straight to the callback, and is only wired into this test server.
const webUrl = process.env["YOMAWARI_E2E_WEB_URL"] ?? "http://localhost:4173";
const callbackUrl = new URL("/api/auth/callback?code=test&state=test-state", webUrl);
const sso: EveSso = {
  startLogin: () => ({ url: callbackUrl.href, state: "test-state", codeVerifier: "test-verifier" }),
  exchangeCode(code, verifier) {
    if (code !== "test" || verifier !== "test-verifier") {
      return Promise.reject(new Error("Invalid fake SSO grant"));
    }
    return Promise.resolve({
      characterId: toCharacterId(90000001),
      characterName: "Test Pilot",
      scopes: [],
      refreshToken: null,
    });
  },
  refresh: () => Promise.reject(new Error("Invalid fixture refresh")),
  revoke: () => Promise.resolve(),
};

const data = new URL("../../../data/", import.meta.url);
const map = await new UniverseFileRepository(fileURLToPath(new URL("universe.json", data))).load();
const options = {
  registerStorage: registerMemoryStorage,
  sso,
  webUrl,
  analyticsMeasurementId: process.env["YOMAWARI_GA_MEASUREMENT_ID"],
  adUnit: process.env["YOMAWARI_AD_UNIT"],
  secureCookies: false,
};
const container = createApiContainer({ load: () => Promise.resolve(map.graph) }, options);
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
  });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
