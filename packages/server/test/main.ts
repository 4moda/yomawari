import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { seedLatestSnapshot } from "./latest-snapshot";
import { createKillmailObserved } from "@yomawari/shared/domain/activity/killmail-observed.event";
import { KILLMAIL_EVENTS_TOKEN, registerLocalFeed } from "../src/composition/local-feed.registry";
import { createNodeHttpServer } from "../src/handler/local-http.handler";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { type EveSso } from "../src/application/identity/eve-sso.port";
import { createApiContainer } from "../src/composition-root";
import { ESI_SCOPE_READ_ONLINE } from "../src/application/game-client/game-client.port";
import { createLocalAccountSwitchFixture } from "../src/local-account-switch.fixture";
import {
  ESI_SCOPE_READ_LOCATION,
  LOCATION_SOURCE_TOKEN,
} from "../src/application/location/location-source.port";
import {
  ANSIBLEX_SOURCE_TOKEN,
  ANSIBLEX_SCOPES,
} from "../src/application/cartography/ansiblex-source.port";
import { createSettings, defaultSettings } from "@yomawari/shared/domain/identity/settings.entity";
import { restoreJumpBridgeSet } from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import { SqliteJumpBridgeSetRepository } from "../src/infrastructure/cartography/jump-bridge/sqlite-jump-bridge-set.repository";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  acceptTerms,
  TERMS_VERSION,
} from "@yomawari/shared/domain/identity/terms-acceptance.entity";
import { SqliteTermsAcceptanceRepository } from "../src/infrastructure/identity/terms/sqlite-terms-acceptance.repository";
import { SqliteSettingsRepository } from "../src/infrastructure/identity/settings/sqlite-settings.repository";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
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
const switchEnabled = process.env["YOMAWARI_E2E_ACCOUNT_SWITCH"] === "1";
const ordinaryAccountEnabled = process.env["YOMAWARI_E2E_ORDINARY_LOCAL_ACCOUNT"] === "1";
const accountFixture = rosterEnabled || switchEnabled || ordinaryAccountEnabled;
const preferencesEnabled = switchEnabled && process.env["YOMAWARI_E2E_ACCOUNT_PREFERENCES"] === "1";
const staticUniverseEnabled =
  switchEnabled && process.env["YOMAWARI_E2E_ACCOUNT_STATIC_UNIVERSE"] === "1";
const latestSnapshotEnabled =
  staticUniverseEnabled && process.env["YOMAWARI_E2E_ACCOUNT_LATEST_SNAPSHOT"] === "1";
const onlineRosterEnabled =
  staticUniverseEnabled && process.env["YOMAWARI_E2E_ACCOUNT_ONLINE_ROSTER"] === "1";
const intelEnabled =
  onlineRosterEnabled && preferencesEnabled && process.env["YOMAWARI_E2E_ACCOUNT_INTEL"] === "1";
const bridgeWarningEnabled =
  onlineRosterEnabled &&
  preferencesEnabled &&
  process.env["YOMAWARI_E2E_ACCOUNT_BRIDGE_WARNING"] === "1";
const autoAnsiblexEnabled =
  preferencesEnabled && process.env["YOMAWARI_E2E_ACCOUNT_ANSIBLEX_AUTO"] === "1";
const switchScopes = [
  ESI_SCOPE_READ_LOCATION,
  ...(preferencesEnabled || ordinaryAccountEnabled ? ANSIBLEX_SCOPES : []),
  ...(onlineRosterEnabled ? [ESI_SCOPE_READ_ONLINE] : []),
];
// This fixture exercises the real HTTP handler and storage with only local synthetic auth.
// Deny external Node fetch even when the map normally asks for public ESI data.
if (accountFixture || process.env["YOMAWARI_E2E_OFFLINE"] === "1") {
  globalThis.fetch = () =>
    Promise.reject(new Error("External requests disabled in account fixture"));
}
let rosterAttempt = 0;
const sso: EveSso = {
  startLogin() {
    if (!accountFixture)
      return { url: callbackUrl.href, state: "test-state", codeVerifier: "test-verifier" };
    const attempt = ++rosterAttempt;
    const state = "test-state-" + String(attempt);
    const url = new URL(callbackUrl);
    url.searchParams.set("state", state);
    const second = ordinaryAccountEnabled ? attempt >= 3 : attempt % 2 === 0;
    url.searchParams.set("code", second ? "second" : "test");
    return { url: url.href, state, codeVerifier: "test-verifier" };
  },
  exchangeCode(code, verifier) {
    const second = accountFixture && code === "second";
    if ((code !== "test" && !second) || verifier !== "test-verifier") {
      return Promise.reject(new Error("Invalid fake SSO grant"));
    }
    return Promise.resolve({
      characterId: toCharacterId(second ? 90000002 : 90000001),
      characterName: second ? "Second Pilot" : "Test Pilot",
      ...(accountFixture
        ? { characterOwnerHash: second ? "fixture-owner-b" : "fixture-owner-a" }
        : {}),
      scopes: switchEnabled || ordinaryAccountEnabled ? switchScopes : [],
      refreshToken:
        switchEnabled || ordinaryAccountEnabled
          ? second
            ? "fixture-refresh-b"
            : "fixture-refresh-a"
          : null,
    });
  },
  refresh(token) {
    if (
      (!switchEnabled && !ordinaryAccountEnabled) ||
      (token !== "fixture-refresh-a" && token !== "fixture-refresh-b")
    ) {
      return Promise.reject(new Error("Invalid fixture refresh"));
    }
    const second = token === "fixture-refresh-b";
    return Promise.resolve({
      characterId: toCharacterId(second ? 90000002 : 90000001),
      accessToken: second ? "fixture-access-b" : "fixture-access-a",
      characterOwnerHash: second ? "fixture-owner-b" : "fixture-owner-a",
      scopes: switchScopes,
      expiresAt: new Date(Date.now() + (ordinaryAccountEnabled ? 600_000 : 60_000)),
      refreshToken: null,
    });
  },
  revoke: () => Promise.resolve(),
};

const data = new URL("../../../data/", import.meta.url);
const map = await new UniverseFileRepository(fileURLToPath(new URL("universe.json", data))).load();
const accountDb = accountFixture ? new DatabaseSync(":memory:") : null;
if (accountDb !== null) {
  // The account scenarios start with the terms accepted. The others accept them over the API.
  const accepted = new SqliteTermsAcceptanceRepository(accountDb);
  for (const id of [90000001, 90000002]) {
    await accepted.put(
      acceptTerms(ownerIdForCharacter(toCharacterId(id)), TERMS_VERSION, new Date()),
    );
  }
}
if ((preferencesEnabled || ordinaryAccountEnabled) && accountDb !== null) {
  const ownerId = ownerIdForCharacter(toCharacterId(90000001));
  await new SqliteSettingsRepository(accountDb).put(
    createSettings({
      ...defaultSettings(ownerId),
      watchRange: 4,
      reportMinutes: 15,
      intelChannels: ["Fixture example"],
    }),
  );
}
if (bridgeWarningEnabled && accountDb !== null) {
  const repository = new SqliteJumpBridgeSetRepository(accountDb);
  await repository.put(
    restoreJumpBridgeSet(
      ownerIdForCharacter(toCharacterId(90000001)),
      [{ from: 30000142, to: 30000144 }],
      Date.UTC(2026, 11, 16, 10),
    ),
  );
  await repository.put(
    restoreJumpBridgeSet(
      ownerIdForCharacter(toCharacterId(90000002)),
      [],
      Date.UTC(2026, 11, 16, 11),
    ),
  );
}
const registerStorage: typeof registerMemoryStorage = accountDb
  ? (container) => {
      registerSqliteStorage(container, accountDb);
    }
  : registerMemoryStorage;
const options = {
  registerStorage,
  sso,
  webUrl,
  analyticsMeasurementId: process.env["YOMAWARI_GA_MEASUREMENT_ID"],
  adUnit: process.env["YOMAWARI_AD_UNIT"],
  secureCookies: false,
  ...(rosterEnabled && !switchEnabled ? { experimentalAccountRoster: true as const } : {}),
  ...(ordinaryAccountEnabled ? { ordinaryLocalAccount: true as const } : {}),
};
const container = createApiContainer({ load: () => Promise.resolve(map.graph) }, options);
const feedState = new R2z2StateRepository(":memory:");
registerLocalFeed(container, feedState);
if (latestSnapshotEnabled) seedLatestSnapshot(feedState);
if (switchEnabled || ordinaryAccountEnabled) {
  container.register(LOCATION_SOURCE_TOKEN, {
    useValue: {
      fetchSystemId(id, token) {
        if (id === 90000001 && token === "fixture-access-a")
          return Promise.resolve(toSystemId(30000142));
        if (id === 90000002 && token === "fixture-access-b")
          return Promise.resolve(toSystemId(30002187));
        return Promise.reject(new Error("Fixture grant and location mismatched"));
      },
    },
  });
}
if (preferencesEnabled) {
  let alphaReads = 0;
  container.register(ANSIBLEX_SOURCE_TOKEN, {
    useValue: {
      find(id, token) {
        const alpha = id === 90000001 && token === "fixture-access-a";
        const bravo = id === 90000002 && token === "fixture-access-b";
        if (!alpha && !bravo) return Promise.reject(new Error("Mismatched fixture Ansiblex grant"));
        if (autoAnsiblexEnabled && bravo) return Promise.resolve([]);
        if (alpha) {
          alphaReads += 1;
          if (alphaReads === 2) return Promise.resolve([]);
          if (alphaReads === 4) return Promise.reject(new Error("Synthetic upstream failure"));
        }
        const from = map.graph.system(toSystemId(alpha ? 30000142 : 30002187));
        const to = map.graph.system(toSystemId(alpha ? 30000143 : 30002189));
        return Promise.resolve([
          { systemId: from.id, name: `${from.name} » ${to.name} - Fixture` },
        ]);
      },
    },
  });
}
let bravoOnlineReads = 0;
const local = switchEnabled ? null : createLocalApp(container, options);
const app =
  local?.app ??
  createLocalAccountSwitchFixture(container, {
    ...options,
    ...(staticUniverseEnabled ? { experimentalStaticUniverseMap: true } : {}),
    ...(onlineRosterEnabled
      ? {
          experimentalRosterOnline: {
            isOnline(id, token) {
              if (id === 90000001 && token === "fixture-access-a")
                return Promise.resolve(!autoAnsiblexEnabled);
              if (id === 90000002 && token === "fixture-access-b")
                return Promise.resolve(bridgeWarningEnabled || ++bravoOnlineReads === 1);
              return Promise.reject(new Error("Fixture grant and presence mismatched"));
            },
          },
        }
      : {}),
    ...(latestSnapshotEnabled ? { experimentalLatestSnapshot: feedState } : {}),
    ...(intelEnabled ? { experimentalBrowserIntel: true } : {}),
    ...(autoAnsiblexEnabled ? { experimentalAutoAnsiblex: {} } : {}),
    ...(preferencesEnabled
      ? { experimentalSharedSettings: true, experimentalCharacterAnsiblex: true }
      : {}),
  });

// Publish a synthetic kill through the real local WebSocket in browser tests.
local?.app.post("/api/test/killmails/:sequence/:id", (ctx) => {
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
const server = createNodeHttpServer(app, hostname);
local?.attach(server);
server.listen(Number(process.env["PORT"] ?? 3100), hostname);
function shutdown(): void {
  local?.close();
  server.close(() => {
    feedState.close();
    accountDb?.close();
  });
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
