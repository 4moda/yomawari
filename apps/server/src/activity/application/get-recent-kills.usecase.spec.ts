import {
  RECENT_KILL_ATTACKERS_MAX,
  RECENT_KILL_WINDOW_MS,
  RECENT_KILLS_MAX,
} from "@yomawari/shared/activity";
import { describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { createKillmail } from "../domain/killmail.entity";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";
import { GET_RECENT_KILLS_USECASE_TOKEN, GetRecentKillsUseCase } from "./get-recent-kills.usecase";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";
import { SHIP_GROUP_SOURCE_TOKEN, type ShipGroupSource } from "./ship-group-source.port";

const NOW = new Date("2026-12-12T12:00:00Z");
const NOBODY = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

function kill(
  id: number,
  systemId: number,
  minutesAgo: number,
  victim = {},
  attackers: Parameters<typeof createKillmail>[0]["attackers"] = [NOBODY, NOBODY],
) {
  return createKillmail({
    id,
    occurredAt: new Date(NOW.getTime() - minutesAgo * 60_000),
    systemId,
    victim: { ...NOBODY, ...victim },
    attackers,
    totalValue: 1000,
  });
}

function setUp(kills: ReturnType<typeof kill>[], names: [number, string][] = []) {
  const fetchRecentKills = vi.fn<KillmailSource["fetchRecentKills"]>(() => Promise.resolve(kills));
  const resolveNames = vi.fn<EntityNameSource["resolveNames"]>(() =>
    Promise.resolve(new Map(names)),
  );
  // Rifter (587) is a frigate (25), Sabre (22456) an interdictor (541).
  const resolveShipGroups = vi.fn<ShipGroupSource["resolveShipGroups"]>(() =>
    Promise.resolve(
      new Map([
        [587, 25],
        [22456, 541],
      ]),
    ),
  );
  const useCase = new GetRecentKillsUseCase(
    { fetchRecentKills, historySince: () => null },
    { resolveNames },
    { resolveShipGroups },
    () => NOW,
  );
  return { useCase, fetchRecentKills, resolveNames, resolveShipGroups };
}

describe("GetRecentKillsUseCase", () => {
  it("asks for the last 15 minutes and keeps the newest kill of each system, newest first", async () => {
    const { useCase, fetchRecentKills } = setUp([
      kill(1, 30000142, 9),
      kill(2, 30002813, 4),
      kill(3, 30000142, 2),
      kill(4, 30000144, 12),
    ]);

    const result = await useCase.execute();

    expect(fetchRecentKills).toHaveBeenCalledWith(new Date(NOW.getTime() - RECENT_KILL_WINDOW_MS));
    expect(result.observedAt).toEqual(NOW);
    expect(result.kills.map((k) => k.killmailId)).toEqual([3, 2, 4]);
  });

  it("names the victims with one lookup, null where there is no one or no name", async () => {
    const victim = {
      characterId: 91000001,
      corporationId: 98000001,
      allianceId: 99000001,
      shipTypeId: 587,
    };
    const { useCase, resolveNames } = setUp(
      [kill(1, 30000142, 1, victim), kill(2, 30002813, 2, { shipTypeId: 587 })],
      [
        [587, "Rifter"],
        [91000001, "Some Pilot"],
        [99000001, "Some Alliance"],
      ],
    );

    const result = await useCase.execute();

    expect(resolveNames).toHaveBeenCalledTimes(1);
    expect(resolveNames).toHaveBeenCalledWith([587, 91000001, 98000001, 99000001]);
    expect(result.kills[0]).toEqual({
      killmailId: 1,
      systemId: 30000142,
      occurredAt: new Date("2026-12-12T11:59:00Z"),
      victimCharacterId: 91000001,
      victimName: "Some Pilot",
      victimCorporationName: null,
      victimAllianceId: 99000001,
      victimAllianceName: "Some Alliance",
      victimShipTypeId: 587,
      victimShipGroupId: 25,
      victimShipName: "Rifter",
      attackerCount: 2,
      attackers: [],
    });
    expect(result.kills[1]).toMatchObject({ victimCharacterId: null, victimName: null });
  });

  it("gives the player attackers with their ship groups, no more than the maximum", async () => {
    const players = Array.from({ length: RECENT_KILL_ATTACKERS_MAX + 1 }, (_, i) => ({
      ...NOBODY,
      characterId: 92000000 + i,
      shipTypeId: 22456,
    }));
    const npc = { ...NOBODY, shipTypeId: 1234 };
    const { useCase, resolveShipGroups } = setUp([
      kill(1, 30000142, 1, { shipTypeId: 587 }, [npc, ...players]),
    ]);

    const [first] = (await useCase.execute()).kills;

    expect(resolveShipGroups).toHaveBeenCalledWith([587, 22456]);
    expect(first?.attackerCount).toBe(RECENT_KILL_ATTACKERS_MAX + 2);
    expect(first?.attackers).toHaveLength(RECENT_KILL_ATTACKERS_MAX);
    expect(first?.attackers[0]).toEqual({
      characterId: 92000000,
      shipTypeId: 22456,
      shipGroupId: 541,
    });
  });

  it("holds no more than the maximum number of systems, the newest ones", async () => {
    const kills = Array.from({ length: RECENT_KILLS_MAX + 5 }, (_, i) =>
      kill(i + 1, 30000001 + i, (RECENT_KILLS_MAX + 5 - i) / 100),
    );

    const result = await setUp(kills).useCase.execute();

    expect(result.kills).toHaveLength(RECENT_KILLS_MAX);
    expect(result.kills[0]?.killmailId).toBe(RECENT_KILLS_MAX + 5);
    expect(result.kills.at(-1)?.killmailId).toBe(6);
  });

  it("shares one load between overlapping calls, then loads again", async () => {
    const { useCase, fetchRecentKills } = setUp([kill(1, 30000142, 1)]);

    await Promise.all([useCase.execute(), useCase.execute()]);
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
      useValue: { fetchRecentKills: () => Promise.resolve([]), historySince: () => null },
    });
    container.register(ENTITY_NAME_SOURCE_TOKEN, {
      useValue: { resolveNames: () => Promise.resolve(new Map()) },
    });
    container.register(SHIP_GROUP_SOURCE_TOKEN, {
      useValue: { resolveShipGroups: () => Promise.resolve(new Map()) },
    });
    container.register(GET_RECENT_KILLS_USECASE_TOKEN, { useClass: GetRecentKillsUseCase });

    expect(container.resolve(GET_RECENT_KILLS_USECASE_TOKEN)).toBeInstanceOf(GetRecentKillsUseCase);
  });
});
