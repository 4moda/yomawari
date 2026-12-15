import { describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
} from "../../application/threat/gang-kill-source.port";
import {
  GANG_FRIEND_SOURCE_TOKEN,
  type GangFriendSource,
} from "../../application/threat/gang-friend-source.port";
import {
  GANG_INTEL_SOURCE_TOKEN,
  type GangIntelSource,
} from "../../application/threat/gang-intel-source.port";
import {
  GANG_SHIP_SOURCE_TOKEN,
  type GangShipSource,
} from "../../application/threat/gang-ship-source.port";
import {
  GET_ACTIVE_GANGS_USECASE_TOKEN,
  GetActiveGangsUseCase,
} from "../../application/threat/get-active-gangs.usecase";
import { DEFAULT_GANG_POLICY } from "@yomawari/domain/threat/gang-policy.value";
import { THREAT_CONTROLLER_TOKEN, ThreatController } from "./threat.controller";

const NOW = new Date("2026-12-08T12:00:00Z");
const SEEN = new Date("2026-12-08T11:30:00Z");
const JITA = toSystemId(30000142);
const ships: GangShipSource = {
  resolveShipGroups: () => Promise.resolve(new Map([[1, 898]])),
  roleOfShipGroup: () => "blackOps",
};

const noIntel: GangIntelSource = { fetchIntel: () => Promise.resolve([]) };
const noFriends: GangFriendSource = {
  friendsOf: () =>
    Promise.resolve({ relationOf: () => "neutral", bandOf: () => "neutral", personalized: false }),
};

describe("ThreatController", () => {
  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(GANG_KILL_SOURCE_TOKEN, {
      useValue: { fetchKills: () => Promise.resolve([]) },
    });
    container.register(GANG_SHIP_SOURCE_TOKEN, { useValue: ships });
    container.register(GANG_INTEL_SOURCE_TOKEN, { useValue: noIntel });
    container.register(GANG_FRIEND_SOURCE_TOKEN, { useValue: noFriends });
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
        { fetchKills: () => Promise.reject(new Error("no data")) },
        ships,
        { findSystemName: () => null },
        noIntel,
        noFriends,
        DEFAULT_GANG_POLICY,
        () => NOW,
      ),
    );

    expect(await controller.gangs(null)).toMatchObject({ error: { code: "unavailable" } });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("maps active gangs into GangsResponse with UTC ISO 8601 timestamps", async () => {
    const controller = new ThreatController(
      new GetActiveGangsUseCase(
        {
          fetchKills: () =>
            Promise.resolve([
              {
                systemId: JITA,
                occurredAt: SEEN,
                attackers: [1, 2, 3].map((id) => ({
                  characterId: toCharacterId(id),
                  corporationId: null,
                  allianceId: null,
                  shipTypeId: 1,
                })),
              },
            ]),
        },
        ships,
        { findSystemName: (id) => (id === JITA ? "Jita" : null) },
        noIntel,
        noFriends,
        DEFAULT_GANG_POLICY,
        () => NOW,
      ),
    );

    expect(await controller.gangs(null)).toEqual({
      gangs: [
        {
          id: "gang-1",
          memberCount: 3,
          memberIds: [1, 2, 3],
          lastSystemId: 30000142,
          lastSystemName: "Jita",
          lastSeenAt: "2026-12-08T11:30:00.000Z",
          lastSource: "killmail",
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
