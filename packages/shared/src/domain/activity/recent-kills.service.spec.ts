import { describe, expect, it } from "vitest";
import { createKillmail, type KillmailInput } from "./killmail.entity";
import {
  assembleRecentKills,
  classifyRecentKills,
  DEFAULT_RECENT_KILLS_LIMITS,
  materializeRecentKills,
  selectRecentKills,
  type RecentKillsViewer,
} from "./recent-kills.service";

const NOW = new Date("2026-12-12T12:00:00Z");
const CUTOFF_10M = new Date(NOW.getTime() - 10 * 60_000);
const RIFTER = 587;
const SABRE = 22456;
const CAPSULE = 670;
const NOBODY = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};
const pilot = (
  characterId: number,
  shipTypeId: number | null = SABRE,
  shipGroupId: number | null = shipTypeId === RIFTER ? 25 : shipTypeId === SABRE ? 541 : null,
) => ({
  ...NOBODY,
  characterId,
  shipTypeId,
  shipGroupId,
});

const ANONYMOUS: RecentKillsViewer = {
  characterId: null,
  relationOf: () => "neutral",
  bandOf: () => "neutral",
};

const VIEWER_ID = 90000000;

const VIEWER: RecentKillsViewer = {
  characterId: VIEWER_ID,
  relationOf: ({ allianceId }) => {
    if (allianceId === 99) return "friendly";
    return allianceId === 66 ? "hostile" : "neutral";
  },
  bandOf: ({ allianceId }) => {
    if (allianceId === 99) return "friendly";
    if (allianceId === 66) return "bad";
    return allianceId === 55 ? "terrible" : "neutral";
  },
};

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

function lookup(
  names: readonly [number, string][] = [],
  tickers: readonly [number, string][] = [[99, "FRND"]],
  shipGroups?: ReadonlyMap<number, number>,
) {
  const nameMap = new Map(names);
  const tickerMap = new Map(tickers);
  return {
    nameOf: (id: number | null) => (id === null ? null : (nameMap.get(id) ?? null)),
    ...(shipGroups === undefined
      ? {}
      : {
          shipGroupOf: (id: number | null) => (id === null ? null : (shipGroups.get(id) ?? null)),
        }),
    tickerOf: (who: {
      readonly corporationId: number | null;
      readonly allianceId: number | null;
    }) => tickerMap.get(who.allianceId ?? who.corporationId ?? 0) ?? null,
  };
}

describe("recent-kills.service", () => {
  it("assembles system presence and records with names, ship groups from kills, and tickers", () => {
    const victim = {
      ...pilot(91, RIFTER, 25),
      corporationId: 98,
      allianceId: 99,
    };
    const result = assembleRecentKills({
      kills: [kill(1, 30000142, 1, [pilot(92), pilot(93), pilot(94, null, null)], victim)],
      cutoff: CUTOFF_10M,
      viewer: VIEWER,
      lookup: lookup([
        [RIFTER, "Rifter"],
        [91, "Some Pilot"],
        [99, "Friendly Alliance"],
      ]),
    });

    expect(result.truncated).toBe(false);
    expect(result.recordsTruncated).toBe(false);
    expect(result.kills).toEqual([
      {
        killmailId: 1,
        systemId: 30000142,
        occurredAt: new Date("2026-12-12T11:59:00Z"),
        victimCharacterId: 91,
        victimName: "Some Pilot",
        victimCorporationName: null,
        victimAllianceId: 99,
        victimAllianceName: "Friendly Alliance",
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
          pilots: [
            {
              characterId: 92,
              name: null,
              corporationId: null,
              corporationName: null,
              allianceId: null,
              allianceName: null,
              shipTypeId: SABRE,
              shipGroupId: 541,
              shipName: null,
              ticker: null,
              killmailId: 1,
              lastSeenAt: new Date("2026-12-12T11:59:00Z"),
              friendly: false,
            },
            {
              characterId: 93,
              name: null,
              corporationId: null,
              corporationName: null,
              allianceId: null,
              allianceName: null,
              shipTypeId: SABRE,
              shipGroupId: 541,
              shipName: null,
              ticker: null,
              killmailId: 1,
              lastSeenAt: new Date("2026-12-12T11:59:00Z"),
              friendly: false,
            },
            {
              characterId: 94,
              name: null,
              corporationId: null,
              corporationName: null,
              allianceId: null,
              allianceName: null,
              shipTypeId: null,
              shipGroupId: null,
              shipName: null,
              ticker: null,
              killmailId: 1,
              lastSeenAt: new Date("2026-12-12T11:59:00Z"),
              friendly: false,
            },
          ],
        },
        losses: {
          playerCount: 1,
          friendlyCount: 1,
          ships: [
            { shipGroupId: 25, shipTypeId: RIFTER, shipName: "Rifter", count: 1, friendlyCount: 1 },
          ],
          pilots: [
            {
              characterId: 91,
              name: "Some Pilot",
              corporationId: 98,
              corporationName: null,
              allianceId: 99,
              allianceName: "Friendly Alliance",
              shipTypeId: RIFTER,
              shipGroupId: 25,
              shipName: "Rifter",
              ticker: "FRND",
              killmailId: 1,
              lastSeenAt: new Date("2026-12-12T11:59:00Z"),
              friendly: true,
            },
          ],
          latestAt: new Date("2026-12-12T11:59:00Z"),
        },
      },
    ]);
    expect(result.records[0]?.victim).toMatchObject({
      characterId: 91,
      name: "Some Pilot",
      shipGroupId: 25,
      shipName: "Rifter",
      ticker: "FRND",
      standing: "friendly",
    });
  });

  it("keeps a ship older than cutoff when its pod is inside the window, without counting the ship in presence", () => {
    const ship = kill(1, 30000142, 12, [pilot(92)], pilot(91, RIFTER));
    const pod = kill(2, 30000142, 8, [pilot(92)], pilot(91, CAPSULE, 29));
    const between = kill(3, 30000142, 9, [pilot(93)]);
    const gone = kill(4, 30000142, 11, [pilot(93)]);

    const result = assembleRecentKills({
      kills: [pod, between, gone, ship],
      cutoff: CUTOFF_10M,
      viewer: ANONYMOUS,
      lookup: lookup(),
    });

    expect(
      result.records.map(({ killmailId, pod: p }) => [killmailId, p?.killmailId ?? null]),
    ).toEqual([
      [1, 2],
      [3, null],
    ]);
    // Presence only includes kills inside the window (pod + between), not the ship from 12m ago.
    expect(result.kills[0]?.killCount).toBe(2);
  });

  it("classifies viewer self as friendly on records and distinguishes bad/terrible/neutral standings", () => {
    const of = (id: number, allianceId: number | null, characterId = 90 + id) =>
      kill(id, 30000142, id, [pilot(92)], { ...pilot(characterId), allianceId });
    const result = assembleRecentKills({
      kills: [of(1, null, VIEWER_ID), of(2, 66), of(3, 55), of(4, 11)],
      cutoff: CUTOFF_10M,
      viewer: VIEWER,
      lookup: lookup(),
    });

    expect(result.records.map((r) => r.victim.standing)).toEqual([
      "friendly",
      "bad",
      "terrible",
      "neutral",
    ]);
  });

  it("lists non-friends before friends while keeping total counts unbounded", () => {
    const friends = Array.from({ length: 3 }, (_, i) => ({
      ...pilot(92000000 + i),
      allianceId: 99,
    }));
    const hostile = { ...pilot(93000000), allianceId: 66 };

    const result = assembleRecentKills({
      kills: [kill(1, 30000142, 1, [...friends, hostile])],
      cutoff: CUTOFF_10M,
      viewer: VIEWER,
      lookup: lookup(),
      limits: { maxSystems: 10, maxPilots: 2, maxRecordsPerSystem: 10, maxAttackers: 2 },
    });

    expect(result.kills[0]?.attackers.playerCount).toBe(4);
    expect(result.kills[0]?.attackers.friendlyCount).toBe(3);
    expect(result.kills[0]?.attackers.pilots.map((p) => [p.characterId, p.friendly])).toEqual([
      [93000000, false],
      [92000000, true],
    ]);
    expect(result.records[0]?.attackers.playerCount).toBe(4);
    expect(result.records[0]?.attackers.friendlyCount).toBe(3);
    expect(result.records[0]?.attackers.ships).toMatchObject([{ count: 4, friendlyCount: 3 }]);
    expect(result.records[0]?.attackers.pilots.map((p) => [p.characterId, p.friendly])).toEqual([
      [93000000, false],
      [92000000, true],
    ]);
  });

  it("bounds systems and records per system while reserving slots for every reported system", () => {
    const moves = Array.from({ length: 5 }, (_, i) => kill(i + 1, 30000200 + i, 1, [pilot(92)]));
    const quiet = kill(9000, 30000144, 9, [pilot(93)]);
    const npcOnly = kill(9001, 30000145, 1, [NOBODY], NOBODY);

    const result = assembleRecentKills({
      kills: [...moves, quiet, npcOnly],
      cutoff: CUTOFF_10M,
      viewer: ANONYMOUS,
      lookup: lookup(),
      limits: { maxSystems: 2, maxPilots: 10, maxRecordsPerSystem: 1, maxAttackers: 5 },
    });

    expect(result.kills).toHaveLength(2);
    expect(result.truncated).toBe(false);
    expect(result.recordsTruncated).toBe(true);
    const recordedSystems = new Set(result.records.map((r) => r.systemId));
    expect(result.kills.every((k) => recordedSystems.has(k.systemId))).toBe(true);
    expect(recordedSystems.has(30000145 as never)).toBe(false);
  });

  it("produces the same output through the staged helpers as assembleRecentKills", () => {
    const kills = [
      kill(1, 30000142, 3, [pilot(92, SABRE, null)], pilot(91, RIFTER, null)),
      kill(
        2,
        30000142,
        2,
        [pilot(92, SABRE, null), pilot(93, SABRE, null)],
        pilot(91, CAPSULE, 29),
      ),
    ];
    const groups = new Map([
      [RIFTER, 25],
      [SABRE, 541],
    ]);
    const resolver = {
      ...lookup(
        [
          [91, "Victim"],
          [RIFTER, "Rifter"],
        ],
        [[99, "FRND"]],
        groups,
      ),
      shipGroupOf: (id: number | null) => (id === null ? null : (groups.get(id) ?? null)),
    };

    const selected = selectRecentKills(kills, CUTOFF_10M, DEFAULT_RECENT_KILLS_LIMITS);
    const classified = classifyRecentKills(selected, VIEWER, DEFAULT_RECENT_KILLS_LIMITS);
    const staged = materializeRecentKills(classified, VIEWER, resolver);
    const direct = assembleRecentKills({
      kills,
      cutoff: CUTOFF_10M,
      viewer: VIEWER,
      lookup: resolver,
    });

    expect(staged).toEqual(direct);
  });
});
