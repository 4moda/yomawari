import { describe, expect, it } from "vitest";
import { assembleRecentKillsDto } from "./recent-kill-assembly.usecase";
import type { PublishedKill } from "./system-kill-assembly.usecase";

const participant = (
  characterId: number | null,
  shipTypeId: number | null,
  shipGroupId: number | null,
  corporationId: number | null = 98000001,
  allianceId: number | null = 99000001,
) => ({
  characterId,
  corporationId,
  allianceId,
  shipTypeId,
  shipGroupId,
});

const kill = (
  id: number,
  sequence: number,
  occurredAt: string,
  victim: ReturnType<typeof participant>,
  attackers: ReturnType<typeof participant>[] = [],
): PublishedKill => ({
  id,
  sequence,
  systemId: 30000142,
  occurredAt,
  totalValue: 1_000_000,
  victim,
  attackers,
});

const neutralViewer = {
  characterId: 91000001,
  relationOf: () => "neutral" as const,
  bandOf: () => "neutral" as const,
};

describe("assembleRecentKillsDto", () => {
  it("deduplicates by highest sequence, merges pods across cutoff, and resolves names/tickers/groups", () => {
    const cutoff = new Date("2026-12-12T11:50:00.000Z");
    const shipVictim = participant(10, 587, 25);
    const podVictim = participant(10, 670, 29);
    const attacker = participant(20, 629, 26, 98000002, null);

    const assembled = assembleRecentKillsDto(
      [
        // Ship lost 2 minutes before cutoff; pod lost inside window -> merged into one record.
        kill(100, 1, "2026-12-12T11:48:00.000Z", shipVictim, [attacker]),
        // Duplicate kill with higher sequence overrides the older one.
        kill(101, 2, "2026-12-12T11:51:00.000Z", podVictim, []),
        kill(101, 3, "2026-12-12T11:51:00.000Z", podVictim, [attacker]),
        // Too old even for pod merge -> ignored.
        kill(99, 0, "2026-12-12T11:40:00.000Z", participant(30, 587, 25), []),
      ],
      {
        "10": "Victim Pilot",
        "20": "Attacker Pilot",
        "587": "Rifter",
        "629": "Rupture",
        "670": "Capsule",
        "98000001": "Victim Corp",
        "98000002": "Attacker Corp",
        "99000001": "Victim Alliance",
      },
      { "99000001": "VALL", "98000002": "ACOR" },
      cutoff,
      neutralViewer,
    );

    expect(assembled.truncated).toBe(false);
    expect(assembled.recordsTruncated).toBe(false);
    expect(assembled.kills).toHaveLength(1);
    expect(assembled.kills[0]).toMatchObject({
      killmailId: 101,
      systemId: 30000142,
      attackers: {
        playerCount: 1,
        pilots: [{ characterId: 20, name: "Attacker Pilot", shipGroupId: 26, shipName: "Rupture" }],
      },
      losses: {
        playerCount: 1,
        pilots: [{ characterId: 10, name: "Victim Pilot", shipGroupId: 29, shipName: "Capsule" }],
      },
    });
    expect(assembled.records).toHaveLength(1);
    expect(assembled.records[0]).toMatchObject({
      killmailId: 100,
      attackerIdentity: "20",
      occurredAt: "2026-12-12T11:48:00.000Z",
      pod: { killmailId: 101, occurredAt: "2026-12-12T11:51:00.000Z", totalValue: 1_000_000 },
      victim: { characterId: 10, name: "Victim Pilot", ticker: "VALL", standing: "neutral" },
      attackers: {
        playerCount: 1,
        pilots: [{ characterId: 20, name: "Attacker Pilot", ticker: "ACOR", friendly: false }],
      },
    });
  });

  it("classifies friends and standings using the viewer", () => {
    const cutoff = new Date("2026-12-12T11:50:00.000Z");
    const assembled = assembleRecentKillsDto(
      [
        kill(200, 1, "2026-12-12T11:55:00.000Z", participant(91000001, 587, 25), [
          participant(20, 629, 26),
        ]),
      ],
      {},
      {},
      cutoff,
      {
        characterId: 91000001,
        relationOf: (who) => (who.characterId === 20 ? "hostile" : "friendly"),
        bandOf: (who) => (who.characterId === 20 ? "terrible" : "neutral"),
      },
    );

    expect(assembled.records[0]?.victim.standing).toBe("friendly");
    expect(assembled.kills[0]?.losses.friendlyCount).toBe(1);
    expect(assembled.kills[0]?.attackers.friendlyCount).toBe(0);
  });

  it("uses every eligible attacker for group identity without reordering the displayed pilots", () => {
    const occurredAt = "2026-12-12T11:55:00.000Z";
    const victim = participant(100, 587, 25);
    const npc = participant(null, 629, 26);
    const mk = (id: number, players: readonly number[]) =>
      kill(id, id, occurredAt, victim, [...players.map((who) => participant(who, 629, 26)), npc]);
    const assembled = assembleRecentKillsDto(
      [
        mk(104, [1, 2, 3, 4, 5, 6]),
        mk(103, [6, 1, 2, 3, 4, 5]),
        mk(102, [1, 2, 3, 4, 5, 7]),
        mk(101, []),
        kill(100, 100, occurredAt, npc, [npc]),
      ],
      {},
      {},
      new Date("2026-12-12T11:50:00.000Z"),
      neutralViewer,
    );
    expect(
      assembled.records.map(({ killmailId, attackerIdentity, attackers }) => ({
        killmailId,
        attackerIdentity,
        count: attackers.playerCount,
        listed: attackers.pilots.map(({ characterId }) => characterId),
      })),
    ).toEqual([
      { killmailId: 104, attackerIdentity: "1,2,3,4,5,6", count: 6, listed: [1, 2, 3, 4, 5] },
      { killmailId: 103, attackerIdentity: "1,2,3,4,5,6", count: 6, listed: [6, 1, 2, 3, 4] },
      { killmailId: 102, attackerIdentity: "1,2,3,4,5,7", count: 6, listed: [1, 2, 3, 4, 5] },
      { killmailId: 101, attackerIdentity: "", count: 0, listed: [] },
    ]);
    expect(assembled.records[0]?.attackers).not.toHaveProperty("playerIds");
  });

  it("keeps multi-digit IDs and duplicate counts distinct without ambiguous concatenation", () => {
    const occurredAt = "2026-12-12T11:55:00.000Z";
    const victim = participant(100, 587, 25);
    const entries = [
      [1, 23],
      [3, 12],
      [1, 1, 2],
      [1, 2, 2],
    ].map((ids, index) =>
      kill(
        100 - index,
        index,
        occurredAt,
        victim,
        ids.map((id) => participant(id, 629, 26)),
      ),
    );
    const result = assembleRecentKillsDto(
      entries,
      {},
      {},
      new Date("2026-12-12T11:50:00.000Z"),
      neutralViewer,
    );
    expect(result.records.map(({ attackerIdentity }) => attackerIdentity)).toEqual([
      "1,23",
      "3,12",
      "1,1,2",
      "1,2,2",
    ]);
  });
});
