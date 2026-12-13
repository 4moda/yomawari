import { RECENT_KILL_PILOTS_MAX, RECENT_KILLS_MAX } from "@yomawari/shared/activity";
import { describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { createKillmail, type KillmailInput } from "../../domain/activity/killmail.entity";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import { FRIEND_SOURCE_TOKEN, type FriendSource } from "./friend-source.port";
import { GET_RECENT_KILLS_USECASE_TOKEN, GetRecentKillsUseCase } from "./get-recent-kills.usecase";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";
import { SHIP_GROUP_SOURCE_TOKEN, type ShipGroupSource } from "./ship-group-source.port";

const NOW = new Date("2026-12-12T12:00:00Z");
const RIFTER = 587;
const SABRE = 22456;
const NOBODY = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};
const pilot = (characterId: number, shipTypeId: number | null = SABRE) => ({
  ...NOBODY,
  characterId,
  shipTypeId,
});
const VIEWER = { characterId: toCharacterId(90000000), accessToken: "token", scopes: [] };

function kill(
  id: number,
  systemId: number,
  minutesAgo: number,
  attackers: KillmailInput["attackers"] = [pilot(91000000 + id)],
  victim: KillmailInput["victim"] = NOBODY,
) {
  return createKillmail({
    id,
    occurredAt: new Date(NOW.getTime() - minutesAgo * 60_000),
    systemId,
    victim,
    attackers,
    totalValue: 1000,
  });
}

function setUp(kills: ReturnType<typeof kill>[], names: [number, string][] = []) {
  const fetchRecentKills = vi.fn<KillmailSource["fetchRecentKills"]>(() => Promise.resolve(kills));
  const historySince = vi.fn<KillmailSource["historySince"]>(
    () => new Date(NOW.getTime() - 10 * 60 * 1000),
  );
  const blockedUntil = vi.fn<KillmailSource["blockedUntil"]>(() => null);
  const resolveNames = vi.fn<EntityNameSource["resolveNames"]>(() =>
    Promise.resolve(new Map(names)),
  );
  const resolveShipGroups = vi.fn<ShipGroupSource["resolveShipGroups"]>(() =>
    Promise.resolve(
      new Map([
        [RIFTER, 25],
        [SABRE, 541],
      ]),
    ),
  );
  // For a viewer, alliance 99 is friendly and 66 hostile; without a viewer all are neutral.
  const friendsOf = vi.fn<FriendSource["friendsOf"]>((viewer) =>
    Promise.resolve({
      relationOf: ({ allianceId }) => {
        if (viewer !== null && allianceId === 99) return "friendly";
        return viewer !== null && allianceId === 66 ? "hostile" : "neutral";
      },
      personalized: viewer !== null,
    }),
  );
  const useCase = new GetRecentKillsUseCase(
    { fetchRecentKills, historySince, blockedUntil },
    { resolveNames },
    { resolveShipGroups },
    { friendsOf },
    () => NOW,
  );
  return {
    useCase,
    historySince,
    blockedUntil,
    fetchRecentKills,
    resolveNames,
    resolveShipGroups,
    friendsOf,
  };
}

/** A listed pilot of kill 1 (a minute ago) with no names. */
function listed(characterId: number, shipTypeId: number | null, shipGroupId: number | null) {
  return {
    characterId,
    name: null,
    corporationId: null,
    corporationName: null,
    allianceId: null,
    allianceName: null,
    shipTypeId,
    shipGroupId,
    shipName: null,
    killmailId: 1,
    lastSeenAt: new Date("2026-12-12T11:59:00Z"),
    friendly: false,
  };
}

describe("GetRecentKillsUseCase", () => {
  it("loads each window on its own, and shares the load of calls for the same one", async () => {
    const { useCase, fetchRecentKills } = setUp([kill(1, 30000142, 9)]);

    await Promise.all([
      useCase.execute(null, 30),
      useCase.execute(null, 30),
      useCase.execute(null, 5),
    ]);

    expect(fetchRecentKills.mock.calls).toEqual([
      [new Date(NOW.getTime() - 30 * 60 * 1000)],
      [new Date(NOW.getTime() - 5 * 60 * 1000)],
    ]);
  });

  it("asks for the last 10 minutes by default and gives one entry per system, the newest kill first", async () => {
    const { useCase, fetchRecentKills } = setUp([
      kill(1, 30000142, 9),
      kill(2, 30002813, 4),
      kill(3, 30000142, 2),
    ]);

    const result = await useCase.execute();

    expect(fetchRecentKills).toHaveBeenCalledWith(new Date(NOW.getTime() - 10 * 60 * 1000));
    expect(result.observedAt).toEqual(NOW);
    expect(result.kills.map((k) => [k.killmailId, k.killCount])).toEqual([
      [3, 2],
      [2, 1],
    ]);
  });

  it("names the victim, and gives attackers and losses apart with their ships", async () => {
    const victim = {
      ...pilot(91, RIFTER),
      corporationId: 98,
      allianceId: 97,
    };
    const { useCase, resolveNames, resolveShipGroups } = setUp(
      [kill(1, 30000142, 1, [pilot(92), pilot(93), pilot(94, null)], victim)],
      [
        [RIFTER, "Rifter"],
        [91, "Some Pilot"],
        [97, "Some Alliance"],
      ],
    );

    const [system] = (await useCase.execute()).kills;

    expect(resolveNames).toHaveBeenCalledTimes(1);
    // The victim (also the loss), then the attackers: every id once.
    expect(resolveNames).toHaveBeenCalledWith([RIFTER, 91, 98, 97, SABRE, 92, 93, 94]);
    expect(resolveShipGroups).toHaveBeenCalledWith([RIFTER, SABRE]);
    expect(system).toEqual({
      killmailId: 1,
      systemId: 30000142,
      occurredAt: new Date("2026-12-12T11:59:00Z"),
      victimCharacterId: 91,
      victimName: "Some Pilot",
      victimCorporationName: null,
      victimAllianceId: 97,
      victimAllianceName: "Some Alliance",
      victimShipTypeId: RIFTER,
      victimShipGroupId: 25,
      victimShipName: "Rifter",
      killCount: 1,
      newestKillAt: new Date("2026-12-12T11:59:00Z"),
      attackers: {
        playerCount: 3,
        friendlyCount: 0,
        ships: [
          { shipGroupId: 541, shipTypeId: SABRE, shipName: null, count: 2, friendlyCount: 0 },
          { shipGroupId: null, shipTypeId: null, shipName: null, count: 1, friendlyCount: 0 },
        ],
        pilots: [listed(92, SABRE, 541), listed(93, SABRE, 541), listed(94, null, null)],
      },
      losses: {
        playerCount: 1,
        friendlyCount: 0,
        ships: [
          { shipGroupId: 25, shipTypeId: RIFTER, shipName: "Rifter", count: 1, friendlyCount: 0 },
        ],
        pilots: [
          {
            ...listed(91, RIFTER, 25),
            name: "Some Pilot",
            corporationId: 98,
            allianceId: 97,
            allianceName: "Some Alliance",
            shipName: "Rifter",
          },
        ],
        latestAt: new Date("2026-12-12T11:59:00Z"),
      },
    });
  });

  it("counts the viewer's friends on both sides, and nobody's without a viewer", async () => {
    const friend = (characterId: number, shipTypeId = SABRE) => ({
      ...pilot(characterId, shipTypeId),
      allianceId: 99,
    });
    const { useCase, friendsOf } = setUp([
      kill(1, 30000142, 1, [friend(91), pilot(92)], friend(93, RIFTER)),
    ]);

    const mine = await useCase.execute(VIEWER);
    expect(friendsOf).toHaveBeenCalledWith(VIEWER);
    expect(mine.personalized).toBe(true);
    expect(mine.kills[0]?.attackers).toMatchObject({
      playerCount: 2,
      friendlyCount: 1,
      ships: [{ count: 2, friendlyCount: 1 }],
    });
    expect(mine.kills[0]?.losses).toMatchObject({ playerCount: 1, friendlyCount: 1 });

    const anyone = await useCase.execute();
    expect(anyone.personalized).toBe(false);
    expect(anyone.kills[0]?.attackers.friendlyCount).toBe(0);
  });

  it("takes only friendly players as friends, not hostile or neutral ones", async () => {
    const of = (characterId: number, allianceId: number) => ({ ...pilot(characterId), allianceId });
    const { useCase } = setUp([kill(1, 30000142, 1, [of(91, 99), of(92, 66), of(93, 55)])]);

    const [system] = (await useCase.execute(VIEWER)).kills;

    expect(system?.attackers.friendlyCount).toBe(1);
    expect(system?.attackers.pilots.map((p) => [p.characterId, p.friendly])).toEqual([
      [92, false],
      [93, false],
      [91, true],
    ]);
  });

  it("counts every player of a large fleet, listing a bounded number, friends last", async () => {
    const friends = Array.from({ length: RECENT_KILL_PILOTS_MAX }, (_, i) => ({
      ...pilot(92000000 + i),
      allianceId: 99,
    }));
    const hostile = pilot(93000000);
    const { useCase } = setUp([kill(1, 30000142, 1, [...friends, hostile])]);

    const [system] = (await useCase.execute(VIEWER)).kills;

    expect(system?.attackers.playerCount).toBe(RECENT_KILL_PILOTS_MAX + 1);
    expect(system?.attackers.friendlyCount).toBe(RECENT_KILL_PILOTS_MAX);
    expect(system?.attackers.ships[0]?.count).toBe(RECENT_KILL_PILOTS_MAX + 1);
    expect(system?.attackers.pilots).toHaveLength(RECENT_KILL_PILOTS_MAX);
    expect(system?.attackers.pilots.map((p) => [p.characterId, p.friendly]).slice(0, 2)).toEqual([
      [93000000, false],
      [92000000, true],
    ]);
  });

  it("holds no more than the maximum number of systems, the newest ones", async () => {
    const kills = Array.from({ length: RECENT_KILLS_MAX + 5 }, (_, i) =>
      kill(i + 1, 30000001 + i, (RECENT_KILLS_MAX + 5 - i) / 100),
    );

    const result = await setUp(kills).useCase.execute();

    expect(result.kills).toHaveLength(RECENT_KILLS_MAX);
    expect(result.truncated).toBe(true);
    expect(result.kills[0]?.killmailId).toBe(RECENT_KILLS_MAX + 5);
    expect(result.kills.at(-1)?.killmailId).toBe(6);
  });

  it("says how far back the kills go, and that nothing was left out", async () => {
    const { useCase, historySince } = setUp([kill(1, 30000142, 1)]);
    const warmingUp = new Date(NOW.getTime() - 60_000);
    historySince.mockReturnValueOnce(warmingUp);

    expect(await useCase.execute()).toMatchObject({ since: warmingUp, truncated: false });
    historySince.mockReturnValueOnce(null);
    expect((await useCase.execute()).since).toEqual(NOW);
  });

  it("shares one load between overlapping calls, then loads again", async () => {
    const { useCase, fetchRecentKills } = setUp([kill(1, 30000142, 1)]);

    await Promise.all([useCase.execute(), useCase.execute(VIEWER)]);
    expect(fetchRecentKills).toHaveBeenCalledTimes(1);

    await useCase.execute();
    expect(fetchRecentKills).toHaveBeenCalledTimes(2);
  });

  it("rejects while the killmail source has no data", async () => {
    const { useCase, fetchRecentKills } = setUp([]);
    fetchRecentKills.mockRejectedValueOnce(new Error("No current data"));

    await expect(useCase.execute()).rejects.toThrow("No current data");
  });

  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(KILLMAIL_SOURCE_TOKEN, {
      useValue: {
        fetchRecentKills: () => Promise.resolve([]),
        blockedUntil: () => null,
        historySince: () => null,
      },
    });
    container.register(ENTITY_NAME_SOURCE_TOKEN, {
      useValue: { resolveNames: () => Promise.resolve(new Map()) },
    });
    container.register(SHIP_GROUP_SOURCE_TOKEN, {
      useValue: { resolveShipGroups: () => Promise.resolve(new Map()) },
    });
    container.register(FRIEND_SOURCE_TOKEN, {
      useValue: {
        friendsOf: () => Promise.resolve({ relationOf: () => "neutral", personalized: false }),
      },
    });
    container.register(GET_RECENT_KILLS_USECASE_TOKEN, { useClass: GetRecentKillsUseCase });

    expect(container.resolve(GET_RECENT_KILLS_USECASE_TOKEN)).toBeInstanceOf(GetRecentKillsUseCase);
  });
});
