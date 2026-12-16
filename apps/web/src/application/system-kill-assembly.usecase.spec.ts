import { describe, expect, it } from "vitest";
import { assembleSystemKills, type PublishedKill } from "./system-kill-assembly.usecase";

describe("assembleSystemKills", () => {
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
      () => "friendly",
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      killmailId: 1,
      totalValue: 2,
      victimShipName: "Ship",
      victimTicker: "CORP",
      victimStanding: "friendly",
      pod: { killmailId: 2 },
    });
  });
});
