import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import {
  ACTIVITY_SOURCE_TOKEN,
  type ActivitySource,
} from "../../application/activity/activity-source.port";
import { FRIEND_SOURCE_TOKEN } from "../../application/activity/friend-source.port";
import {
  GET_RECENT_KILLS_USECASE_TOKEN,
  GetRecentKillsUseCase,
} from "../../application/activity/get-recent-kills.usecase";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  GetSystemActivityUseCase,
} from "../../application/activity/get-system-activity.usecase";
import { SYSTEM_KILL_LIST_REPOSITORY_TOKEN } from "../../application/activity/system-kill-list-repository.port";
import { KNOWN_SYSTEM_SOURCE_TOKEN } from "../../application/activity/known-system-source.port";
import { ENTITY_NAME_SOURCE_TOKEN } from "../../application/activity/entity-name-source.port";
import {
  GET_SYSTEM_KILLS_USECASE_TOKEN,
  GetSystemKillsUseCase,
} from "../../application/activity/get-system-kills.usecase";
import { SHIP_GROUP_SOURCE_TOKEN } from "../../application/activity/ship-group-source.port";
import {
  SYSTEM_KILL_SOURCE_TOKEN,
  type SystemKillSource,
} from "../../application/activity/system-kill-source.port";
import {
  KILLMAIL_SOURCE_TOKEN,
  type KillmailSource,
} from "../../application/activity/killmail-source.port";
import { createKillmail } from "@yomawari/domain/activity/killmail.entity";
import { createSystemActivity } from "@yomawari/domain/activity/system-activity.value";
import { TICKER_SOURCE_TOKEN } from "../../application/activity/ticker-source.port";
import { ACTIVITY_CONTROLLER_TOKEN, ActivityController } from "./activity.controller";

const NOW = new Date("2026-12-08T12:00:00Z");

function makeController(
  activitySource: ActivitySource = {
    fetchSystemActivity: () =>
      Promise.resolve([
        createSystemActivity({
          systemId: 30004759,
          shipJumps: 120,
          shipKills: 3,
          podKills: 1,
          npcKills: 45,
          observedAt: NOW,
        }),
      ]),
  },
  killmailSource: KillmailSource = {
    blockedUntil: () => null,
    historySince: () => new Date("2026-12-08T09:00:00Z"),
    fetchRecentKills: () =>
      Promise.resolve([
        createKillmail({
          id: 1001,
          occurredAt: new Date("2026-12-08T11:45:00Z"),
          systemId: 30004759,
          victim: {
            characterId: null,
            corporationId: null,
            allianceId: null,
            shipTypeId: null,
            shipGroupId: null,
          },
          attackers: [],
          totalValue: 1000,
        }),
      ]),
  },
  systemKillSource: SystemKillSource = {
    fetchSystemKills: () =>
      Promise.resolve([
        createKillmail({
          id: 1001,
          occurredAt: new Date("2026-12-08T11:45:00Z"),
          systemId: 30004759,
          victim: {
            characterId: null,
            corporationId: null,
            allianceId: null,
            shipTypeId: 587,
            shipGroupId: null,
          },
          attackers: [],
          totalValue: 1000,
        }),
      ]),
  },
) {
  return new ActivityController(
    new GetSystemActivityUseCase(activitySource, killmailSource, () => NOW),
    new GetSystemKillsUseCase(
      systemKillSource,
      { resolveNames: () => Promise.resolve(new Map([[587, "Rifter"]])) },
      // A live feed of its own, with no kill and two hours of history.
      {
        fetchRecentKills: () => Promise.resolve([]),
        blockedUntil: () => null,
        historySince: () => new Date("2026-12-08T10:00:00Z"),
      },
      {
        friendsOf: () =>
          Promise.resolve({
            relationOf: () => "neutral",
            bandOf: () => "neutral",
            personalized: false,
          }),
      },
      // Nothing saved yet.
      { get: () => Promise.resolve(null), put: () => Promise.resolve() },
      { knownTickers: () => new Map(), loadTickers: () => Promise.resolve(new Map()) },
      () => NOW,
    ),
    new GetRecentKillsUseCase(
      killmailSource,
      { resolveNames: () => Promise.resolve(new Map()) },
      { resolveShipGroups: () => Promise.resolve(new Map()) },
      {
        friendsOf: () =>
          Promise.resolve({
            relationOf: () => "neutral",
            bandOf: () => "neutral",
            personalized: false,
          }),
      },
      { knownTickers: () => new Map(), loadTickers: () => Promise.resolve(new Map()) },
      () => NOW,
    ),
    // The one system of the test map.
    { has: (systemId) => systemId === 30004759 },
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ActivityController", () => {
  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(ACTIVITY_SOURCE_TOKEN, {
      useValue: { fetchSystemActivity: () => Promise.resolve([]) },
    });
    container.register(KILLMAIL_SOURCE_TOKEN, {
      useValue: {
        fetchRecentKills: () => Promise.resolve([]),
        blockedUntil: () => null,
        historySince: () => null,
      },
    });
    container.register(GET_SYSTEM_ACTIVITY_USECASE_TOKEN, {
      useClass: GetSystemActivityUseCase,
    });
    container.register(SYSTEM_KILL_SOURCE_TOKEN, {
      useValue: { fetchSystemKills: () => Promise.resolve([]) },
    });
    container.register(ENTITY_NAME_SOURCE_TOKEN, {
      useValue: { resolveNames: () => Promise.resolve(new Map()) },
    });
    container.register(SYSTEM_KILL_LIST_REPOSITORY_TOKEN, {
      useValue: { get: () => Promise.resolve(null), put: () => Promise.resolve() },
    });
    container.register(GET_SYSTEM_KILLS_USECASE_TOKEN, { useClass: GetSystemKillsUseCase });
    container.register(SHIP_GROUP_SOURCE_TOKEN, {
      useValue: { resolveShipGroups: () => Promise.resolve(new Map()) },
    });
    container.register(FRIEND_SOURCE_TOKEN, {
      useValue: {
        friendsOf: () =>
          Promise.resolve({
            relationOf: () => "neutral",
            bandOf: () => "neutral",
            personalized: false,
          }),
      },
    });
    container.register(TICKER_SOURCE_TOKEN, {
      useValue: { knownTickers: () => new Map(), loadTickers: () => Promise.resolve(new Map()) },
    });
    container.register(GET_RECENT_KILLS_USECASE_TOKEN, { useClass: GetRecentKillsUseCase });
    container.register(KNOWN_SYSTEM_SOURCE_TOKEN, { useValue: { has: () => true } });
    container.register(ACTIVITY_CONTROLLER_TOKEN, { useClass: ActivityController });

    expect(container.resolve(ACTIVITY_CONTROLLER_TOKEN)).toBeInstanceOf(ActivityController);
  });

  it("returns merged system activity DTOs with UTC ISO 8601 observedAt", async () => {
    const controller = makeController();

    expect(await controller.systems()).toEqual({
      systems: [
        {
          systemId: 30004759,
          shipJumps: 120,
          shipKills: 3,
          podKills: 1,
          npcKills: 45,
          recentKills: 1,
        },
      ],
      observedAt: "2026-12-08T12:00:00.000Z",
      recentKillsSince: "2026-12-08T11:00:00.000Z",
    });
  });

  it("returns 503 unavailable when the ESI activity source fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controller = makeController({
      fetchSystemActivity: () => Promise.reject(new Error("ESI answered 503")),
    });

    expect(await controller.systems()).toEqual({
      error: {
        code: "unavailable",
        message: "System activity data is temporarily unavailable",
      },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.flat().join(" ")).toContain("ESI answered 503");
  });

  it("returns the recent kills with ISO times", async () => {
    const player = {
      characterId: 91000001,
      corporationId: null,
      allianceId: null,
      shipTypeId: null,
      shipGroupId: null,
    };
    const controller = makeController(undefined, {
      blockedUntil: () => null,
      historySince: () => null,
      fetchRecentKills: () =>
        Promise.resolve([
          createKillmail({
            id: 1001,
            occurredAt: new Date("2026-12-08T11:55:00Z"),
            systemId: 30004759,
            victim: player,
            attackers: [],
            totalValue: 1000,
          }),
        ]),
    });

    expect(await controller.recentKills({}, null)).toMatchObject({
      kills: [
        {
          killmailId: 1001,
          occurredAt: "2026-12-08T11:55:00.000Z",
          newestKillAt: "2026-12-08T11:55:00.000Z",
          attackers: { playerCount: 0 },
          losses: { playerCount: 1, latestAt: "2026-12-08T11:55:00.000Z" },
        },
      ],
      records: [
        {
          killmailId: 1001,
          systemId: 30004759,
          occurredAt: "2026-12-08T11:55:00.000Z",
          victim: { characterId: 91000001, standing: "neutral" },
          attackers: { playerCount: 0 },
        },
      ],
      recordsTruncated: false,
      personalized: false,
      observedAt: "2026-12-08T12:00:00.000Z",
    });
  });

  it("returns 503 unavailable, not an empty list, while there is no killmail data", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controller = makeController(undefined, {
      blockedUntil: () => null,
      historySince: () => null,
      fetchRecentKills: () => Promise.reject(new Error("No current data")),
    });

    expect(await controller.recentKills({}, null)).toMatchObject({
      error: { code: "unavailable" },
    });
  });

  it("says until when the feed is blocked, also while older kills are still there", async () => {
    const controller = makeController(undefined, {
      blockedUntil: () => new Date("2026-12-08T13:00:00Z"),
      historySince: () => new Date("2026-12-08T11:00:00Z"),
      fetchRecentKills: () => Promise.resolve([]),
    });

    expect(await controller.recentKills({}, null)).toMatchObject({
      error: { code: "unavailable", retryAt: "2026-12-08T13:00:00.000Z" },
    });
  });

  it("returns a system's kills with names and ISO times", async () => {
    expect(await makeController().kills({ systemId: "30004759" }, null)).toEqual({
      systemId: 30004759,
      kills: [
        {
          killmailId: 1001,
          occurredAt: "2026-12-08T11:45:00.000Z",
          victimShipTypeId: 587,
          victimShipName: "Rifter",
          victimCharacterId: null,
          victimName: null,
          victimCorporationId: null,
          victimCorporationName: null,
          victimAllianceId: null,
          victimAllianceName: null,
          victimTicker: null,
          victimStanding: "neutral",
          attackerShipTypeId: null,
          attackerShipName: null,
          attackerCount: 0,
          totalValue: 1000,
          pod: null,
        },
      ],
      missing: null,
      personalized: false,
      observedAt: "2026-12-08T12:00:00.000Z",
    });
  });

  it("refuses a system that is not on the map, without asking for it", async () => {
    const fetchSystemKills = vi.fn<SystemKillSource["fetchSystemKills"]>();
    const controller = makeController(undefined, undefined, { fetchSystemKills });

    expect(await controller.kills({ systemId: "30000001" }, null)).toMatchObject({
      error: { code: "notFound" },
    });
    expect(fetchSystemKills).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "abc", "30004759.5", "-30004759", "1", "33000000"])(
    "refuses the system id %s without asking zKillboard",
    async (systemId) => {
      const fetchSystemKills = vi.fn<SystemKillSource["fetchSystemKills"]>();
      const controller = makeController(undefined, undefined, { fetchSystemKills });

      expect(
        await controller.kills(systemId === undefined ? {} : { systemId }, null),
      ).toMatchObject({
        error: { code: "badRequest" },
      });
      expect(fetchSystemKills).not.toHaveBeenCalled();
    },
  );

  it("returns 503 unavailable when the kills cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controller = makeController(undefined, undefined, {
      fetchSystemKills: () => Promise.reject(new Error("zKillboard answered 502")),
    });

    expect(await controller.kills({ systemId: "30004759" }, null)).toMatchObject({
      error: { code: "unavailable" },
    });
  });
});
