import { describe, expect, it, vi } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createKillmail } from "../../domain/activity/killmail.entity";
import type { EntityNameSource } from "./entity-name-source.port";
import { GetSystemKillsUseCase } from "./get-system-kills.usecase";
import type { KillmailSource } from "./killmail-source.port";
import type { SystemKillmail, SystemKillSource } from "./system-kill-source.port";

const NOW = new Date("2026-12-12T12:00:00Z");
const TAMA = toSystemId(30002813);
const NOBODY = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

function ago(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * 60_000);
}

function liveKill(id: number, minutesAgo: number, systemId = TAMA) {
  return createKillmail({
    id,
    occurredAt: ago(minutesAgo),
    systemId,
    victim: NOBODY,
    attackers: [NOBODY, NOBODY, NOBODY],
    totalValue: 5000,
  });
}

function kill(id: number, minutesAgo: number, victim = {}): SystemKillmail {
  const killmail = createKillmail({
    id,
    occurredAt: new Date(NOW.getTime() - minutesAgo * 60_000),
    systemId: TAMA,
    victim: { ...NOBODY, ...victim },
    attackers: [],
    totalValue: 1000,
  });
  return { ...killmail, attackerCount: 2 };
}

function setUp(kills: SystemKillmail[], names: [number, string][] = []) {
  const fetchSystemKills = vi.fn<SystemKillSource["fetchSystemKills"]>(() =>
    Promise.resolve(kills),
  );
  const resolveNames = vi.fn<EntityNameSource["resolveNames"]>(() =>
    Promise.resolve(new Map(names)),
  );
  // A live feed that holds nothing and covers two hours, unless a test fills it.
  const fetchRecentKills = vi.fn<KillmailSource["fetchRecentKills"]>(() => Promise.resolve([]));
  const historySince = vi.fn<KillmailSource["historySince"]>(() => ago(120));
  const useCase = new GetSystemKillsUseCase(
    { fetchSystemKills },
    { resolveNames },
    { fetchRecentKills, historySince, blockedUntil: () => null },
    () => NOW,
  );
  return { useCase, fetchSystemKills, resolveNames, fetchRecentKills, historySince };
}

describe("GetSystemKillsUseCase", () => {
  it("names the victim with one lookup, null where there is no name", async () => {
    const victim = { shipTypeId: 587, characterId: 91000001, corporationId: 98000001 };
    const { useCase, resolveNames } = setUp(
      [kill(1, 10, victim), kill(2, 20, victim)],
      [
        [587, "Rifter"],
        [91000001, "Some Pilot"],
      ],
    );

    const result = await useCase.execute(TAMA);

    expect(result.observedAt).toEqual(NOW);
    expect(result.kills[0]).toEqual({
      killmailId: 1,
      occurredAt: new Date("2026-12-12T11:50:00Z"),
      victimShipName: "Rifter",
      victimName: "Some Pilot",
      victimCorporationName: null,
      victimAllianceName: null,
      attackerCount: 2,
      totalValue: 1000,
    });
    expect(resolveNames).toHaveBeenCalledTimes(1);
    expect(resolveNames).toHaveBeenCalledWith([587, 91000001, 98000001]);
  });

  it("keeps the source's order", async () => {
    const result = await setUp([kill(2, 1), kill(1, 5)]).useCase.execute(TAMA);

    expect(result.kills.map((k) => k.killmailId)).toEqual([2, 1]);
  });

  it("shares one load between overlapping calls for a system, then loads again", async () => {
    const { useCase, fetchSystemKills } = setUp([kill(1, 1)]);

    await Promise.all([useCase.execute(TAMA), useCase.execute(TAMA)]);
    expect(fetchSystemKills).toHaveBeenCalledTimes(1);

    await useCase.execute(TAMA);
    expect(fetchSystemKills).toHaveBeenCalledTimes(2);
  });

  it("rejects when the killmail source fails", async () => {
    const { useCase, fetchSystemKills } = setUp([]);
    fetchSystemKills.mockRejectedValueOnce(new Error("zKillboard answered 502"));

    await expect(useCase.execute(TAMA)).rejects.toThrow("502");
  });

  it("puts the live feed's kills first, once each, and fills in older ones from the list", async () => {
    const { useCase, fetchRecentKills } = setUp([kill(2, 30), kill(1, 40)]);
    fetchRecentKills.mockResolvedValue([
      liveKill(2, 30),
      liveKill(3, 1),
      liveKill(4, 2, toSystemId(30000142)),
    ]);

    const result = await useCase.execute(TAMA);

    expect(result.kills.map(({ killmailId }) => killmailId)).toEqual([3, 2, 1]);
    // From the live feed, not the list.
    expect(result.kills[1]).toMatchObject({ attackerCount: 3, totalValue: 5000 });
    expect(result.missing).toBeNull();
  });

  it("answers from the live feed when the list fails, and says older kills are missing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { useCase, fetchSystemKills, fetchRecentKills } = setUp([]);
    fetchSystemKills.mockRejectedValue(new Error("zKillboard answered 500"));
    fetchRecentKills.mockResolvedValue([liveKill(3, 1)]);

    const result = await useCase.execute(TAMA);

    expect(result.kills.map(({ killmailId }) => killmailId)).toEqual([3]);
    expect(result.missing).toBe("older");
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("misses nothing when the list fails but the live feed fills the whole answer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { useCase, fetchSystemKills, fetchRecentKills } = setUp([]);
    fetchSystemKills.mockRejectedValue(new Error("zKillboard answered 500"));
    fetchRecentKills.mockResolvedValue(Array.from({ length: 16 }, (_, i) => liveKill(i + 1, i)));

    const result = await useCase.execute(TAMA);

    expect(result.kills).toHaveLength(15);
    expect(result.kills[0]?.killmailId).toBe(1);
    expect(result.missing).toBeNull();
    warn.mockRestore();
  });

  it.each([
    ["has no data", null],
    ["is still filling up", ago(10)],
  ])("says the newest may be missing while the live feed %s", async (_, since) => {
    const { useCase, historySince } = setUp([kill(1, 40)]);
    historySince.mockReturnValue(since);

    const result = await useCase.execute(TAMA);

    expect(result.kills).toHaveLength(1);
    expect(result.missing).toBe("recent");
  });
});
