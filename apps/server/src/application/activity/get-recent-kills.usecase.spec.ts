import {
  RECENT_KILL_ATTACKERS_MAX,
  RECENT_KILL_PILOTS_MAX,
  RECENT_KILL_RECORDS_PER_SYSTEM,
  RECENT_KILLS_MAX,
} from "@yomawari/shared/activity";
import { describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { createKillmail, type KillmailInput } from "@yomawari/domain/activity/killmail.entity";
import { assembleRecentKills } from "@yomawari/domain/activity/recent-kills.service";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import { FRIEND_SOURCE_TOKEN, type FriendSource } from "./friend-source.port";
import { GET_RECENT_KILLS_USECASE_TOKEN, GetRecentKillsUseCase } from "./get-recent-kills.usecase";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";
import { SHIP_GROUP_SOURCE_TOKEN, type ShipGroupSource } from "./ship-group-source.port";
import { TICKER_SOURCE_TOKEN, type TickerSource } from "./ticker-source.port";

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
      // Alliance 66 is at -5 ("bad"), 55 at -10 ("terrible").
      bandOf: ({ allianceId }) => {
        if (viewer !== null && allianceId === 99) return "friendly";
        if (viewer !== null && allianceId === 66) return "bad";
        return viewer !== null && allianceId === 55 ? "terrible" : "neutral";
      },
      personalized: viewer !== null,
    }),
  );
  const knownTickers = vi.fn<TickerSource["knownTickers"]>(() => new Map([[99, "FRND"]]));
  const useCase = new GetRecentKillsUseCase(
    { fetchRecentKills, historySince, blockedUntil },
    { resolveNames },
    { resolveShipGroups },
    { friendsOf },
    { knownTickers, loadTickers: () => Promise.resolve(new Map()) },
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
      [new Date(NOW.getTime() - 35 * 60 * 1000)],
      // 5 minutes more than asked for, for the ships of pods in the window.
      [new Date(NOW.getTime() - 10 * 60 * 1000)],
    ]);
  });

  it("asks for the last 10 minutes by default and gives one entry per system, the newest kill first", async () => {
    const { useCase, fetchRecentKills } = setUp([
      kill(1, 30000142, 9),
      kill(2, 30002813, 4),
      kill(3, 30000142, 2),
    ]);

    const result = await useCase.execute();

    expect(fetchRecentKills).toHaveBeenCalledWith(new Date(NOW.getTime() - 15 * 60 * 1000));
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

  it("records each kill, the newest first: the victim, friend or not, and the players who did it", async () => {
    const victim = { ...pilot(93, RIFTER), allianceId: 99 };
    const many = Array.from({ length: RECENT_KILL_ATTACKERS_MAX + 2 }, (_, i) =>
      pilot(92000000 + i),
    );
    const { useCase } = setUp(
      [kill(1, 30000142, 5, [NOBODY], victim), kill(2, 30000142, 1, [...many, NOBODY], victim)],
      [
        [RIFTER, "Rifter"],
        [93, "Some Friend"],
      ],
    );

    const { records, recordsTruncated, kills } = await useCase.execute(VIEWER);

    expect(recordsTruncated).toBe(false);
    expect(records.map((r) => r.killmailId)).toEqual([2, 1]);
    expect(records[0]?.victim).toMatchObject({
      name: "Some Friend",
      shipName: "Rifter",
      shipGroupId: 25,
      standing: "friendly",
      ticker: "FRND",
    });
    // NPCs are not counted; the listed players are bounded, the count is not.
    expect(records[0]?.attackers.playerCount).toBe(RECENT_KILL_ATTACKERS_MAX + 2);
    expect(records[0]?.attackers.pilots).toHaveLength(RECENT_KILL_ATTACKERS_MAX);
    expect(records[0]?.attackers.ships).toEqual([
      { shipTypeId: SABRE, shipGroupId: 541, shipName: null, count: RECENT_KILL_ATTACKERS_MAX + 2 },
    ]);
    expect(records[1]?.attackers).toEqual({
      playerCount: 0,
      friendlyCount: 0,
      ships: [],
      pilots: [],
    });
    // The map's side of the system stays as it was: the friend is only counted apart.
    expect(kills[0]?.losses).toMatchObject({ playerCount: 1, friendlyCount: 1 });
  });

  it("takes the viewer for a friend, and nobody for one without a viewer", async () => {
    const { useCase } = setUp([kill(1, 30000142, 1, [pilot(92)], pilot(VIEWER.characterId))]);

    expect((await useCase.execute(VIEWER)).records[0]?.victim.standing).toBe("friendly");
    expect((await useCase.execute()).records[0]?.victim.standing).toBe("neutral");
  });

  it("tells the two hostile standings of victims apart", async () => {
    const of = (id: number, allianceId: number) =>
      kill(id, 30000142, id, [pilot(92)], { ...pilot(90 + id), allianceId });
    const { useCase } = setUp([of(1, 66), of(2, 55), of(3, 11)]);

    const { records } = await useCase.execute(VIEWER);

    expect(records.map((r) => r.victim.standing)).toEqual(["bad", "terrible", "neutral"]);
  });

  it("tells the friends among those who did a kill, and lists the others first", async () => {
    const friend = { ...pilot(95), allianceId: 99 };
    const others = Array.from({ length: RECENT_KILL_ATTACKERS_MAX }, (_, i) => pilot(200 + i));
    const { useCase } = setUp([kill(1, 30000142, 1, [friend, ...others])]);

    const mine = (await useCase.execute(VIEWER)).records[0]?.attackers;
    const anyone = (await useCase.execute()).records[0]?.attackers;

    expect(mine?.friendlyCount).toBe(1);
    expect(mine?.pilots.map((p) => p.friendly)).toEqual([false, false, false, false, false]);
    expect(anyone?.friendlyCount).toBe(0);
    expect(anyone?.pilots[0]?.characterId).toBe(95);
    const few = setUp([kill(1, 30000142, 1, [friend, pilot(200)])]).useCase;
    expect((await few.execute(VIEWER)).records[0]?.attackers.pilots).toMatchObject([
      { characterId: 200, friendly: false },
      { characterId: 95, friendly: true },
    ]);
  });

  it("records a ship and its pod once, with the attackers of both", async () => {
    const ship = kill(1, 30000142, 3, [pilot(92)], pilot(91, RIFTER));
    const pod = kill(2, 30000142, 2, [pilot(92), pilot(93)], pilot(91, 670));
    const { useCase } = setUp([pod, ship]);

    const { records } = await useCase.execute();

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      killmailId: 1,
      pod: { killmailId: 2, occurredAt: pod.occurredAt, totalValue: 1000 },
      attackers: { playerCount: 2 },
    });
  });

  it("keeps a ship older than the window with its pod inside, as new as the pod", async () => {
    // The window is 10 minutes.
    const ship = kill(1, 30000142, 12, [pilot(92)], pilot(91, RIFTER));
    const pod = kill(2, 30000142, 8, [pilot(92)], pilot(91, 670));
    const between = kill(3, 30000142, 9, [pilot(93)]);
    const gone = kill(4, 30000142, 11, [pilot(93)]);
    const { useCase } = setUp([pod, between, gone, ship]);

    const { records } = await useCase.execute();

    expect(records.map(({ killmailId, pod }) => [killmailId, pod?.killmailId ?? null])).toEqual([
      [1, 2],
      [3, null],
    ]);
  });

  it("records no kill without a player", async () => {
    const npc = kill(1, 30000142, 1, [NOBODY], NOBODY);
    expect((await setUp([npc]).useCase.execute()).records).toEqual([]);
  });

  it("bounds the records of each system, so that a busy one does not push another's out", async () => {
    const busy = Array.from({ length: RECENT_KILL_RECORDS_PER_SYSTEM * 30 }, (_, i) =>
      kill(i + 1, 30000142, 1, [pilot(92)]),
    );
    // Older than all of the busy system's.
    const quiet = kill(9000, 30000144, 9, [pilot(93)]);
    const result = await setUp([...busy, quiet]).useCase.execute();

    expect(result.records).toHaveLength(RECENT_KILL_RECORDS_PER_SYSTEM + 1);
    expect(result.records.at(-1)?.systemId).toBe(30000144);
    expect(result.recordsTruncated).toBe(true);
  });

  it("has records for every system of the map, also beyond the newest with only records", async () => {
    // Pilot 92 moves through more systems than are reported: only the last one has a presence, the
    // others only records. An older system with its own player is still reported and recorded.
    const moves = Array.from({ length: RECENT_KILLS_MAX + 5 }, (_, i) =>
      kill(i + 1, 30000200 + i, 1, [pilot(92)]),
    );
    const quiet = kill(9000, 30000144, 9, [pilot(93)]);
    const { records, kills, recordsTruncated } = await setUp([...moves, quiet]).useCase.execute();

    const recorded = new Set(records.map((r) => r.systemId));
    expect(kills.every((k) => recorded.has(k.systemId))).toBe(true);
    expect(recorded.size).toBe(RECENT_KILLS_MAX);
    expect(recordsTruncated).toBe(true);
  });

  it("matches assembleRecentKills for the same killmails, viewer, and lookups", async () => {
    const ship = kill(1, 30000142, 12, [{ ...pilot(92), allianceId: 99 }], {
      ...pilot(91, RIFTER),
      corporationId: 98,
      allianceId: 66,
    });
    const pod = kill(2, 30000142, 8, [pilot(93)], { ...pilot(91, 670), allianceId: 66 });
    const other = kill(3, 30002813, 3, [pilot(94), { ...pilot(95), allianceId: 99 }], {
      ...pilot(VIEWER.characterId, RIFTER),
    });
    const names: [number, string][] = [
      [RIFTER, "Rifter"],
      [SABRE, "Sabre"],
      [91, "Victim Pilot"],
      [92, "Friendly Pilot"],
      [98, "Victim Corp"],
      [66, "Hostile Alliance"],
      [99, "Friendly Alliance"],
    ];
    const kills = [ship, pod, other];
    const { useCase } = setUp(kills, names);

    const fromUseCase = await useCase.execute(VIEWER, 10);
    const nameMap = new Map(names);
    const groupMap = new Map([
      [RIFTER, 25],
      [SABRE, 541],
    ]);
    const tickerMap = new Map([[99, "FRND"]]);
    const fromDomain = assembleRecentKills({
      kills,
      cutoff: new Date(NOW.getTime() - 10 * 60_000),
      viewer: {
        characterId: VIEWER.characterId,
        relationOf: ({ allianceId }) => {
          if (allianceId === 99) return "friendly";
          return allianceId === 66 ? "hostile" : "neutral";
        },
        bandOf: ({ allianceId }) => {
          if (allianceId === 99) return "friendly";
          if (allianceId === 66) return "bad";
          return allianceId === 55 ? "terrible" : "neutral";
        },
      },
      lookup: {
        nameOf: (id) => (id === null ? null : (nameMap.get(id) ?? null)),
        shipGroupOf: (id) => (id === null ? null : (groupMap.get(id) ?? null)),
        tickerOf: (who) => tickerMap.get(who.allianceId ?? who.corporationId ?? 0) ?? null,
      },
    });

    expect({
      kills: fromUseCase.kills,
      records: fromUseCase.records,
      truncated: fromUseCase.truncated,
      recordsTruncated: fromUseCase.recordsTruncated,
    }).toEqual(fromDomain);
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

    expect(container.resolve(GET_RECENT_KILLS_USECASE_TOKEN)).toBeInstanceOf(GetRecentKillsUseCase);
  });
});
