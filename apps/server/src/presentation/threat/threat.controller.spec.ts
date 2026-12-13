import { describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
} from "../../application/threat/gang-kill-source.port";
import {
  GET_ACTIVE_GANGS_USECASE_TOKEN,
  GetActiveGangsUseCase,
} from "../../application/threat/get-active-gangs.usecase";
import { DEFAULT_GANG_POLICY } from "../../domain/threat/gang-policy.value";
import { THREAT_CONTROLLER_TOKEN, ThreatController } from "./threat.controller";

const NOW = new Date("2026-12-08T12:00:00Z");
const SEEN = new Date("2026-12-08T11:30:00Z");
const JITA = toSystemId(30000142);

describe("ThreatController", () => {
  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(GANG_KILL_SOURCE_TOKEN, {
      useValue: { fetchKillObservations: () => Promise.resolve([]) },
    });
    container.register(THREAT_SYSTEM_NAME_LOOKUP_TOKEN, {
      useValue: { findSystemName: () => null },
    });
    container.register(GET_ACTIVE_GANGS_USECASE_TOKEN, { useClass: GetActiveGangsUseCase });
    container.register(THREAT_CONTROLLER_TOKEN, { useClass: ThreatController });

    expect(container.resolve(THREAT_CONTROLLER_TOKEN)).toBeInstanceOf(ThreatController);
  });

  it("answers unavailable when there is no killmail data", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controller = new ThreatController(
      new GetActiveGangsUseCase(
        { fetchKillObservations: () => Promise.reject(new Error("no data")) },
        { findSystemName: () => null },
        DEFAULT_GANG_POLICY,
        () => NOW,
      ),
    );

    expect(await controller.gangs()).toMatchObject({ error: { code: "unavailable" } });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("maps active gangs into GangsResponse with UTC ISO 8601 timestamps", async () => {
    const controller = new ThreatController(
      new GetActiveGangsUseCase(
        {
          fetchKillObservations: () =>
            Promise.resolve([
              {
                systemId: JITA,
                observedAt: SEEN,
                source: "killmail",
                memberIds: [toCharacterId(1), toCharacterId(2), toCharacterId(3)],
                capabilities: ["blackOps"],
              },
            ]),
        },
        { findSystemName: (id) => (id === JITA ? "Jita" : null) },
        DEFAULT_GANG_POLICY,
        () => NOW,
      ),
    );

    expect(await controller.gangs()).toEqual({
      gangs: [
        {
          id: "gang-1",
          memberCount: 3,
          memberIds: [1, 2, 3],
          lastSystemId: 30000142,
          lastSystemName: "Jita",
          lastSeenAt: "2026-12-08T11:30:00.000Z",
          capabilities: ["blackOps"],
          confidence: 0.75,
          sightings: [
            {
              systemId: 30000142,
              systemName: "Jita",
              observedAt: "2026-12-08T11:30:00.000Z",
              source: "killmail",
            },
          ],
        },
      ],
      observedAt: "2026-12-08T12:00:00.000Z",
    });
  });
});
