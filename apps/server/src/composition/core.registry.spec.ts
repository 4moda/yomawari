import { describe, expect, it, vi } from "vitest";
import { ACTIVITY_SOURCE_TOKEN } from "../application/activity/activity-source.port";
import { FRIEND_SOURCE_TOKEN } from "../application/activity/friend-source.port";
import { KILLMAIL_SOURCE_TOKEN } from "../application/activity/killmail-source.port";
import { SHIP_GROUP_SOURCE_TOKEN } from "../application/activity/ship-group-source.port";
import { EsiActivityClient } from "../infrastructure/activity/esi-activity.client";
import { RunKillmailFeed } from "../application/activity/run-killmail-feed.usecase";
import {
  ACTIVITY_CONTROLLER_TOKEN,
  ActivityController,
} from "../presentation/activity/activity.controller";
import { loadStarMap } from "../infrastructure/cartography/star-map.loader";
import {
  JUMP_BRIDGE_CONTROLLER_TOKEN,
  JumpBridgeController,
} from "../presentation/cartography/jump-bridge.controller";
import { MAP_CONTROLLER_TOKEN, MapController } from "../presentation/cartography/map.controller";
import {
  SYSTEM_CONTROLLER_TOKEN,
  SystemController,
} from "../presentation/cartography/system.controller";
import { Container } from "../di/container";
import { CONTACTS_SOURCE_TOKEN } from "../application/diplomacy/contacts-source.port";
import { SOVEREIGNTY_SOURCE_TOKEN } from "../application/diplomacy/sovereignty-source.port";
import { EsiDiplomacyClient } from "../infrastructure/diplomacy/esi-diplomacy.client";
import {
  REFERENCE_DATA_CONTROLLER_TOKEN,
  ReferenceDataController,
} from "../presentation/diplomacy/reference-data.controller";
import {
  HEALTH_CONTROLLER_TOKEN,
  HealthController,
} from "../presentation/health/health.controller";
import {
  ESI_TOKEN_USECASE_TOKEN,
  EsiTokenUseCase,
} from "../application/identity/esi-token.usecase";
import type { EveSso } from "../application/identity/eve-sso.port";
import { LOGIN_USECASE_TOKEN, LoginUseCase } from "../application/identity/login.usecase";
import { AUTH_CONTROLLER_TOKEN, AuthController } from "../presentation/identity/auth.controller";
import {
  SETTINGS_CONTROLLER_TOKEN,
  SettingsController,
} from "../presentation/identity/settings.controller";
import { LOCAL_CONTROLLER_TOKEN, LocalController } from "../presentation/local/local.controller";
import { LOCATION_SOURCE_TOKEN } from "../application/location/location-source.port";
import { EsiLocationClient } from "../infrastructure/location/esi-location.client";
import {
  LOCATION_CONTROLLER_TOKEN,
  LocationController,
} from "../presentation/location/location.controller";
import { PILOT_SOURCE_TOKEN } from "../application/pilot/pilot-source.port";
import { EsiPilotClient } from "../infrastructure/pilot/esi-pilot.client";
import {
  THREAT_CONTROLLER_TOKEN,
  ThreatController,
} from "../presentation/threat/threat.controller";
import { GANG_KILL_SOURCE_TOKEN } from "../application/threat/gang-kill-source.port";
import { GANG_SHIP_SOURCE_TOKEN } from "../application/threat/gang-ship-source.port";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import {
  INGEST_CONTROLLER_TOKEN,
  IngestController,
} from "../presentation/ingestion/ingest.controller";
import { registerCore } from "./core.registry";
import { registerMemoryStorage } from "./memory.registry";

const starMap = loadStarMap({
  formatVersion: 2,
  sde: { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" },
  universeMapBox: { width: 10000, height: 10000 },
  regions: [{ id: 10000002, name: "The Forge" }],
  constellations: [{ id: 20000020, name: "Kimotoro", regionId: 10000002 }],
  systems: [
    {
      id: 30000142,
      name: "Jita",
      securityStatus: 0.945913,
      securityBand: "high",
      regionId: 10000002,
      constellationId: 20000020,
      position: { x: 0, y: 0, z: 0 },
      position2D: { x: 0, y: 0 },
      universeMap: { x: 0, y: 0 },
    },
  ],
  stargates: [],
});

const stubSso: EveSso = {
  startLogin: () => ({ url: "https://sso.test/authorize", state: "s", codeVerifier: "v" }),
  exchangeCode: () =>
    Promise.resolve({
      characterId: toCharacterId(1),
      characterName: "Pilot",
      scopes: [],
      refreshToken: null,
    }),
  refresh: () => Promise.reject(new Error("not used")),
  revoke: () => Promise.resolve(),
};

function withMemoryStorage(sso: EveSso | null): Container {
  const container = new Container();
  registerMemoryStorage(container);
  registerCore(container, { starMap, ships: [], sso, webUrl: "http://localhost:5173/" });
  return container;
}

describe("registerCore", () => {
  it("resolves all controllers and yields null LoginUseCase when SSO is absent", () => {
    const container = withMemoryStorage(null);

    expect(container.resolve(HEALTH_CONTROLLER_TOKEN)).toBeInstanceOf(HealthController);
    expect(container.resolve(MAP_CONTROLLER_TOKEN)).toBeInstanceOf(MapController);
    expect(container.resolve(JUMP_BRIDGE_CONTROLLER_TOKEN)).toBeInstanceOf(JumpBridgeController);
    expect(container.resolve(SYSTEM_CONTROLLER_TOKEN)).toBeInstanceOf(SystemController);
    expect(container.resolve(AUTH_CONTROLLER_TOKEN)).toBeInstanceOf(AuthController);
    expect(container.resolve(SETTINGS_CONTROLLER_TOKEN)).toBeInstanceOf(SettingsController);
    expect(container.resolve(REFERENCE_DATA_CONTROLLER_TOKEN)).toBeInstanceOf(
      ReferenceDataController,
    );
    expect(container.resolve(ACTIVITY_CONTROLLER_TOKEN)).toBeInstanceOf(ActivityController);
    expect(container.resolve(ACTIVITY_SOURCE_TOKEN)).toBeInstanceOf(EsiActivityClient);
    expect(container.resolve(KILLMAIL_SOURCE_TOKEN)).toBeInstanceOf(RunKillmailFeed);
    expect(container.resolve(PILOT_SOURCE_TOKEN)).toBeInstanceOf(EsiPilotClient);
    expect(container.resolve(LOCAL_CONTROLLER_TOKEN)).toBeInstanceOf(LocalController);
    expect(container.resolve(THREAT_CONTROLLER_TOKEN)).toBeInstanceOf(ThreatController);
    expect(container.resolve(LOCATION_CONTROLLER_TOKEN)).toBeInstanceOf(LocationController);
    expect(container.resolve(LOCATION_SOURCE_TOKEN)).toBeInstanceOf(EsiLocationClient);
    expect(container.resolve(ESI_TOKEN_USECASE_TOKEN)).toBeInstanceOf(EsiTokenUseCase);
    expect(container.resolve(INGEST_CONTROLLER_TOKEN)).toBeInstanceOf(IngestController);
    expect(container.resolve(LOGIN_USECASE_TOKEN)).toBeNull();
  });

  it("constructs LoginUseCase when SSO is configured", () => {
    const container = withMemoryStorage(stubSso);

    expect(container.resolve(LOGIN_USECASE_TOKEN)).toBeInstanceOf(LoginUseCase);
  });

  it("shares one EsiDiplomacyClient singleton across SovereigntySource and ContactsSource", () => {
    const container = withMemoryStorage(null);

    const sovereigntySource = container.resolve(SOVEREIGNTY_SOURCE_TOKEN);
    const contactsSource = container.resolve(CONTACTS_SOURCE_TOKEN);

    expect(sovereigntySource).toBeInstanceOf(EsiDiplomacyClient);
    expect(sovereigntySource).toBe(contactsSource);
  });
});

// What the consumers decide is tested beside them; here only that the data gets through.
describe("registerCore adapters", () => {
  it("answers Activity's friends from the viewer's contacts", async () => {
    const container = withMemoryStorage(null);
    container.register(CONTACTS_SOURCE_TOKEN, {
      useValue: {
        fetchAffiliation: () => Promise.resolve({ corporationId: 98000001, allianceId: null }),
        fetchContacts: () => Promise.resolve([]),
      },
    });

    const check = await container.resolve(FRIEND_SOURCE_TOKEN).friendsOf({
      characterId: toCharacterId(91000001),
      accessToken: "token",
      scopes: [],
    });

    expect(check.personalized).toBe(true);
    expect(check.relationOf({ characterId: 4, corporationId: 98000001, allianceId: null })).toBe(
      "friendly",
    );
  });

  it("gives Threat the killmails and the roles of ship groups", async () => {
    const container = withMemoryStorage(null);
    const fetchRecentKills = vi.fn(() => Promise.resolve([]));
    container.register(KILLMAIL_SOURCE_TOKEN, {
      useValue: { fetchRecentKills, blockedUntil: () => null, historySince: () => null },
    });
    const resolveShipGroups = vi.fn(() => Promise.resolve(new Map([[22456, 541]])));
    container.register(SHIP_GROUP_SOURCE_TOKEN, { useValue: { resolveShipGroups } });

    await container.resolve(GANG_KILL_SOURCE_TOKEN).fetchKills(new Date(0));
    const ships = container.resolve(GANG_SHIP_SOURCE_TOKEN);

    expect(fetchRecentKills).toHaveBeenCalledWith(new Date(0));
    expect(await ships.resolveShipGroups([22456])).toEqual(new Map([[22456, 541]]));
    expect(ships.roleOfShipGroup(541)).toBe("interdictor");
  });
});
