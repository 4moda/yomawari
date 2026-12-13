import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import {
  DEFAULT_GANG_MEMORY_WINDOW_MS,
  DEFAULT_GANG_POLICY,
} from "../../domain/threat/gang-policy.value";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
  type GangKillSource,
  type SystemNameLookup,
} from "./gang-kill-source.port";
import { GANG_SHIP_SOURCE_TOKEN, type GangShipSource } from "./gang-ship-source.port";
import { GET_ACTIVE_GANGS_USECASE_TOKEN, GetActiveGangsUseCase } from "./get-active-gangs.usecase";

const NOW = new Date("2026-12-08T12:00:00Z");
const ONE_HOUR_AGO = new Date("2026-12-08T11:00:00Z");
const JITA = toSystemId(30000142);

const systemNames: SystemNameLookup = {
  findSystemName: (id) => (id === JITA ? "Jita" : null),
};

const INTERDICTOR = 22456;
const CYNO_SHIP = 33;
const UNKNOWN_TYPE = 999;
const ships: GangShipSource = {
  resolveShipGroups: () =>
    Promise.resolve(
      new Map([
        [INTERDICTOR, 541],
        [CYNO_SHIP, 1],
      ]),
    ),
  roleOfShipGroup: (groupId) => (groupId === 541 ? "interdictor" : "cyno"),
};
const attacker = (characterId: number, shipTypeId: number) => ({
  characterId: toCharacterId(characterId),
  shipTypeId,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GetActiveGangsUseCase", () => {
  it("detects active gangs and attaches system names and confidence", async () => {
    const fetchKills = vi.fn<GangKillSource["fetchKills"]>(() =>
      Promise.resolve([
        {
          systemId: JITA,
          occurredAt: ONE_HOUR_AGO,
          attackers: [
            attacker(10, INTERDICTOR),
            attacker(20, CYNO_SHIP),
            attacker(30, UNKNOWN_TYPE),
          ],
        },
      ]),
    );
    const resolveShipGroups = vi.fn<GangShipSource["resolveShipGroups"]>((ids) =>
      ships.resolveShipGroups(ids),
    );

    const useCase = new GetActiveGangsUseCase(
      { fetchKills },
      { ...ships, resolveShipGroups },
      systemNames,
      DEFAULT_GANG_POLICY,
      () => NOW,
    );
    const result = await useCase.execute();

    expect(resolveShipGroups).toHaveBeenCalledWith([INTERDICTOR, CYNO_SHIP, UNKNOWN_TYPE]);
    expect(fetchKills).toHaveBeenCalledWith(
      new Date(NOW.getTime() - DEFAULT_GANG_MEMORY_WINDOW_MS),
    );
    expect(result).toEqual({
      gangs: [
        {
          id: "gang-10",
          members: [toCharacterId(10), toCharacterId(20), toCharacterId(30)],
          memberCount: 3,
          lastSystemId: JITA,
          lastSystemName: "Jita",
          lastSeenAt: ONE_HOUR_AGO,
          capabilities: ["interdictor", "cyno"],
          confidence: 0.5,
          sightings: [
            {
              systemId: JITA,
              systemName: "Jita",
              observedAt: ONE_HOUR_AGO,
              source: "killmail",
            },
          ],
        },
      ],
      observedAt: NOW,
    });
  });

  it("rejects when the kill source fails, rather than reporting no gangs", async () => {
    const useCase = new GetActiveGangsUseCase(
      { fetchKills: () => Promise.reject(new Error("zKillboard 503")) },
      ships,
      systemNames,
      DEFAULT_GANG_POLICY,
      () => NOW,
    );

    await expect(useCase.execute()).rejects.toThrow("zKillboard 503");
  });

  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(GANG_KILL_SOURCE_TOKEN, {
      useValue: { fetchKills: () => Promise.resolve([]) },
    });
    container.register(GANG_SHIP_SOURCE_TOKEN, { useValue: ships });
    container.register(THREAT_SYSTEM_NAME_LOOKUP_TOKEN, { useValue: systemNames });
    container.register(GET_ACTIVE_GANGS_USECASE_TOKEN, { useClass: GetActiveGangsUseCase });

    expect(container.resolve(GET_ACTIVE_GANGS_USECASE_TOKEN)).toBeInstanceOf(GetActiveGangsUseCase);
  });
});
