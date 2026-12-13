import { describe, expect, it, vi } from "vitest";
import { ACTIVITY_SOURCE_TOKEN } from "../application/activity/activity-source.port";
import { FRIEND_SOURCE_TOKEN } from "../application/activity/friend-source.port";
import { KILLMAIL_SOURCE_TOKEN } from "../application/activity/killmail-source.port";
import { SHIP_GROUP_SOURCE_TOKEN } from "../application/activity/ship-group-source.port";
import { createKillmail } from "../domain/activity/killmail.entity";
import { EsiActivityClient } from "../infrastructure/activity/esi-activity.client";
import { ZkillboardFeedClient } from "../infrastructure/activity/zkillboard-feed.client";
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
import {
  CONTACTS_SOURCE_TOKEN,
  type ContactsSource,
} from "../application/diplomacy/contacts-source.port";
import { createContactList } from "../domain/diplomacy/contact-list.entity";
import { SOVEREIGNTY_SOURCE_TOKEN } from "../application/diplomacy/sovereignty-source.port";
import { EsiDiplomacyClient } from "../infrastructure/diplomacy/esi-diplomacy.client";
import {
  DIPLOMACY_CONTROLLER_TOKEN,
  DiplomacyController,
} from "../presentation/diplomacy/diplomacy.controller";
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
import { toCharacterId } from "../shared-kernel/character-id.value";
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
  registerCore(container, { starMap, sso, webUrl: "http://localhost:5173/" });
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
    expect(container.resolve(DIPLOMACY_CONTROLLER_TOKEN)).toBeInstanceOf(DiplomacyController);
    expect(container.resolve(ACTIVITY_CONTROLLER_TOKEN)).toBeInstanceOf(ActivityController);
    expect(container.resolve(ACTIVITY_SOURCE_TOKEN)).toBeInstanceOf(EsiActivityClient);
    expect(container.resolve(KILLMAIL_SOURCE_TOKEN)).toBeInstanceOf(ZkillboardFeedClient);
    expect(container.resolve(PILOT_SOURCE_TOKEN)).toBeInstanceOf(EsiPilotClient);
    expect(container.resolve(LOCAL_CONTROLLER_TOKEN)).toBeInstanceOf(LocalController);
    expect(container.resolve(THREAT_CONTROLLER_TOKEN)).toBeInstanceOf(ThreatController);
    expect(container.resolve(LOCATION_CONTROLLER_TOKEN)).toBeInstanceOf(LocationController);
    expect(container.resolve(LOCATION_SOURCE_TOKEN)).toBeInstanceOf(EsiLocationClient);
    expect(container.resolve(ESI_TOKEN_USECASE_TOKEN)).toBeInstanceOf(EsiTokenUseCase);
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

describe("registerCore friends", () => {
  const viewer = { characterId: toCharacterId(91000001), accessToken: "token", scopes: [] };
  const stranger = { characterId: 1, corporationId: 2, allianceId: 3 };
  const corpMate = { characterId: 4, corporationId: 98000001, allianceId: null };
  const blue = { characterId: 5, corporationId: 6, allianceId: 99000002 };
  const red = { characterId: 7, corporationId: 8, allianceId: 99000003 };

  function friendsWith(fetchContacts: ContactsSource["fetchContacts"]) {
    const container = new Container();
    registerMemoryStorage(container);
    registerCore(container, { starMap, sso: null, webUrl: "http://web.test/" });
    container.register(CONTACTS_SOURCE_TOKEN, {
      useValue: {
        fetchAffiliation: () => Promise.resolve({ corporationId: 98000001, allianceId: null }),
        fetchContacts,
      },
    });
    return container.resolve(FRIEND_SOURCE_TOKEN);
  }

  it("takes the own corporation and positive contacts as friends, nobody else", async () => {
    const friends = friendsWith(() =>
      Promise.resolve([
        createContactList("character", [
          { targetKind: "alliance", targetId: 99000002, standing: 5 },
          { targetKind: "alliance", targetId: 99000003, standing: -5 },
        ]),
      ]),
    );

    const check = await friends.friendsOf(viewer);

    expect(check.personalized).toBe(true);
    expect([corpMate, blue, red, stranger].map((p) => check.isFriend(p))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("takes nobody as a friend without a viewer", async () => {
    const check = await friendsWith(() => Promise.resolve([])).friendsOf(null);

    expect(check.personalized).toBe(false);
    expect(check.isFriend(corpMate)).toBe(false);
  });

  it("keeps the own corporation friendly when only the contacts cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const friends = friendsWith(() => Promise.reject(new Error("ESI answered 502")));

    const check = await friends.friendsOf(viewer);

    expect(check.personalized).toBe(false);
    expect([corpMate, blue].map((p) => check.isFriend(p))).toEqual([true, false]);
  });
});

describe("registerCore gang kills", () => {
  const SABRE = 22456;
  const RIFTER = 587;
  const UNKNOWN_TYPE = 999;
  const NPC_TYPE = 17000;

  const participant = (characterId: number | null, shipTypeId: number | null) => ({
    characterId,
    corporationId: null,
    allianceId: null,
    shipTypeId,
    // As the zKillboard readers leave it: a killmail has no ship group.
    shipGroupId: null,
  });

  it("derives capabilities from the groups of the players' ship types", async () => {
    const container = withMemoryStorage(null);
    const kill = createKillmail({
      id: 1,
      occurredAt: new Date("2026-12-12T00:00:00Z"),
      systemId: 30000142,
      victim: participant(null, null),
      attackers: [
        participant(1, SABRE),
        participant(2, RIFTER),
        participant(3, UNKNOWN_TYPE),
        participant(4, null),
        participant(null, NPC_TYPE),
      ],
      totalValue: 0,
    });
    container.register(KILLMAIL_SOURCE_TOKEN, {
      useValue: {
        fetchRecentKills: () => Promise.resolve([kill]),
        blockedUntil: () => null,
        historySince: () => new Date(0),
      },
    });
    const resolveShipGroups = vi.fn(() =>
      Promise.resolve(
        new Map([
          [SABRE, 541],
          [RIFTER, 25],
        ]),
      ),
    );
    container.register(SHIP_GROUP_SOURCE_TOKEN, { useValue: { resolveShipGroups } });

    const [observation] = await container
      .resolve(GANG_KILL_SOURCE_TOKEN)
      .fetchKillObservations(new Date(0));

    expect(resolveShipGroups).toHaveBeenCalledWith([SABRE, RIFTER, UNKNOWN_TYPE]);
    expect(observation?.memberIds).toEqual([1, 2, 3, 4]);
    expect(observation?.capabilities).toEqual(["interdictor"]);
  });
});
