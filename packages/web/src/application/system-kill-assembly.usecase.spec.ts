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
    expect(assembleSystemKills(30000142, [old, latest], {}, {}, () => "friendly")).toMatchObject([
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
    expect(assembleSystemKills(30000142, [base, newer], {}, {}, () => "friendly")).toMatchObject([
      { killmailId: 1, totalValue: 20 },
    ]);
  });
});
