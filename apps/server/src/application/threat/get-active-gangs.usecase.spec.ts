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
import { GET_ACTIVE_GANGS_USECASE_TOKEN, GetActiveGangsUseCase } from "./get-active-gangs.usecase";

const NOW = new Date("2026-12-08T12:00:00Z");
const ONE_HOUR_AGO = new Date("2026-12-08T11:00:00Z");
const JITA = toSystemId(30000142);

const systemNames: SystemNameLookup = {
  findSystemName: (id) => (id === JITA ? "Jita" : null),
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GetActiveGangsUseCase", () => {
  it("detects active gangs and attaches system names and confidence", async () => {
    const fetchKillObservations = vi.fn<GangKillSource["fetchKillObservations"]>(() =>
      Promise.resolve([
        {
          systemId: JITA,
          observedAt: ONE_HOUR_AGO,
          source: "killmail",
          memberIds: [toCharacterId(10), toCharacterId(20), toCharacterId(30)],
          capabilities: ["interdictor", "cyno"],
        },
      ]),
    );

    const useCase = new GetActiveGangsUseCase(
      { fetchKillObservations },
      systemNames,
      DEFAULT_GANG_POLICY,
      () => NOW,
    );
    const result = await useCase.execute();

    expect(fetchKillObservations).toHaveBeenCalledWith(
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
      { fetchKillObservations: () => Promise.reject(new Error("zKillboard 503")) },
      systemNames,
      DEFAULT_GANG_POLICY,
      () => NOW,
    );

    await expect(useCase.execute()).rejects.toThrow("zKillboard 503");
  });

  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(GANG_KILL_SOURCE_TOKEN, {
      useValue: { fetchKillObservations: () => Promise.resolve([]) },
    });
    container.register(THREAT_SYSTEM_NAME_LOOKUP_TOKEN, { useValue: systemNames });
    container.register(GET_ACTIVE_GANGS_USECASE_TOKEN, { useClass: GetActiveGangsUseCase });

    expect(container.resolve(GET_ACTIVE_GANGS_USECASE_TOKEN)).toBeInstanceOf(GetActiveGangsUseCase);
  });
});
