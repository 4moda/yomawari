import { SYSTEM_KILL_ATTACKERS_MAX } from "@yomawari/shared/activity";
import type { RecentKillsViewer } from "@yomawari/shared/domain/activity/recent-kills.service";
import { describe, expect, it } from "vitest";
import { assembleSystemKills, type PublishedKill } from "./system-kill-assembly.usecase";

const friendly: RecentKillsViewer = {
  characterId: null,
  relationOf: () => "friendly",
  bandOf: () => "friendly",
};

describe("assembleSystemKills", () => {
  it("counts the players who did it, and lists the first of them, friends last", () => {
    const someone = (characterId: number | null, corporationId: number) => ({
      characterId,
      corporationId,
      allianceId: null,
      shipTypeId: corporationId === 20 ? 622 : 587,
      shipGroupId: corporationId === 20 ? 26 : 25,
    });
    const [kill] = assembleSystemKills(
      30000142,
      [
        {
          id: 1,
          sequence: 1,
          occurredAt: "2026-12-16T00:00:00Z",
          systemId: 30000142,
          victim: someone(42, 10),
          attackers: [
            someone(null, 1000125),
            someone(1, 10),
            ...Array.from({ length: 9 }, (_, i) => someone(100 + i, 20)),
          ],
          totalValue: 1,
        },
      ],
      { "100": "Enemy", "622": "Stabber", "587": "Rifter" },
      { "20": "FOE" },
      { ...friendly, bandOf: (who) => (who.corporationId === 10 ? "friendly" : "neutral") },
    );

    expect(kill?.attackers).toMatchObject({
      playerCount: 10,
      friendlyCount: 1,
      ships: [
        { shipName: "Stabber", shipGroupId: 26, count: 9, friendlyCount: 0 },
        { shipName: "Rifter", shipGroupId: 25, count: 1, friendlyCount: 1 },
      ],
    });
    expect(kill?.attackers.pilots).toHaveLength(SYSTEM_KILL_ATTACKERS_MAX);
    expect(kill?.attackers.pilots[0]).toMatchObject({ name: "Enemy", ticker: "FOE" });
    expect(kill?.attackers.pilots.some((pilot) => pilot.friendly)).toBe(false);
  });

  it("keeps a kill without any player", () => {
    const npc = {
      characterId: null,
      corporationId: 1000125,
      allianceId: null,
      shipTypeId: 587,
      shipGroupId: 25,
    };
    const entry = {
      id: 1,
      sequence: 1,
      occurredAt: "2026-12-16T00:00:00Z",
      systemId: 30000142,
      victim: npc,
      attackers: [npc],
      totalValue: 7,
    };

    expect(assembleSystemKills(30000142, [entry], {}, {}, friendly)).toMatchObject([
      { killmailId: 1, totalValue: 7, attackers: { playerCount: 0, ships: [], pilots: [] } },
    ]);
  });

  it("uses the newest sequence, filters systems and merges a pilot's capsule", () => {
    const victim = {
      characterId: 42,
      corporationId: 10,
      allianceId: null,
      shipTypeId: 100,
      shipGroupId: 1,
    };
    const kill: PublishedKill = {
      id: 1,
      sequence: 1,
      occurredAt: "2026-12-16T00:00:00Z",
      systemId: 30000142,
      victim,
      attackers: [],
      totalValue: 1,
    };
    const entries: PublishedKill[] = [
      kill,
      { ...kill, sequence: 2, totalValue: 2 },
      {
        ...kill,
        id: 2,
        sequence: 3,
        occurredAt: "2026-12-16T00:01:00Z",
        victim: { ...victim, shipTypeId: 670, shipGroupId: 29 },
      },
      { ...kill, id: 3, systemId: 30002813 },
    ];
    const result = assembleSystemKills(
      30000142,
      entries,
      { "100": "Ship" },
      { "10": "CORP" },
      friendly,
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      killmailId: 1,
      totalValue: 2,
      victim: { shipName: "Ship", shipGroupId: 1, ticker: "CORP", standing: "friendly" },
      pod: { killmailId: 2 },
    });
  });
  it("uses a new publication after raw numbering rolls over when latest overlaps v1 history", () => {
    const occurredAt = "2026-12-15T01:00:00Z";
    const old = {
      id: 1,
      sequence: 50_000,
      systemId: 30000142,
      occurredAt,
      publishedAt: occurredAt,
      totalValue: 10,
      victim: {
        characterId: 1,
        corporationId: null,
        allianceId: null,
        shipTypeId: 587,
        shipGroupId: null,
      },
      attackers: [],
    };
    const latest = {
      ...old,
      sequence: 100,
      cursor: 50_001,
      totalValue: 20,
      publishedAt: "2026-12-15T01:01:00Z",
    };
    expect(assembleSystemKills(30000142, [old, latest], {}, {}, friendly)).toMatchObject([
      { killmailId: 1, totalValue: 20 },
    ]);
  });
  it("prefers the higher cursor when both rows have cursors and sequence order is reversed", () => {
    const base: PublishedKill = {
      id: 1,
      sequence: 50_000,
      cursor: 100,
      systemId: 30000142,
      occurredAt: "2026-12-15T01:00:00Z",
      totalValue: 10,
      victim: {
        characterId: 1,
        corporationId: null,
        allianceId: null,
        shipTypeId: 587,
        shipGroupId: null,
      },
      attackers: [],
    };
    const newer: PublishedKill = { ...base, sequence: 10, cursor: 101, totalValue: 20 };
    expect(assembleSystemKills(30000142, [base, newer], {}, {}, friendly)).toMatchObject([
      { killmailId: 1, totalValue: 20 },
    ]);
  });
});
