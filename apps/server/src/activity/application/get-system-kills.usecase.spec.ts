import { describe, expect, it, vi } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createKillmail } from "../domain/killmail.entity";
import type { EntityNameSource } from "./entity-name-source.port";
import { GetSystemKillsUseCase } from "./get-system-kills.usecase";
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
  const useCase = new GetSystemKillsUseCase({ fetchSystemKills }, { resolveNames }, () => NOW);
  return { useCase, fetchSystemKills, resolveNames };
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
});
