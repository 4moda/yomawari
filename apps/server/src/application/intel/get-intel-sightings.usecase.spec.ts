import { describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/domain/shared-kernel/owner-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { KeptReport } from "@yomawari/domain/intel/intel-board.service";
import type { PlacedReport } from "@yomawari/domain/intel/intel-report.value";
import {
  GET_INTEL_SIGHTINGS_USECASE_TOKEN,
  GetIntelSightingsUseCase,
} from "./get-intel-sightings.usecase";
import { INTEL_DIRECTORY_TOKEN, type IntelDirectory } from "./intel-directory.port";
import {
  INTEL_REPORT_REPOSITORY_TOKEN,
  type IntelReportRepository,
} from "./intel-report-repository.port";

const NOW = new Date("2026-12-14T12:00:00Z");
const JITA = toSystemId(30000142);
const owner = ownerIdForCharacter(toCharacterId(1));
const kept = (part: Partial<PlacedReport>): KeptReport => ({
  scope: "private",
  report: {
    time: new Date(NOW.getTime() - 60_000),
    systemId: JITA,
    gateSystemId: null,
    status: "sighting",
    pilots: [
      { id: toCharacterId(10), name: "Pilot Ten" },
      { id: toCharacterId(10), name: "Pilot Ten" },
      { id: toCharacterId(11), name: "Eleven" },
    ],
    shipTypeIds: [587],
    count: 2,
    notes: [],
    ...part,
  },
});
const directory: IntelDirectory = {
  knownTickers: () => new Map(),
  affiliationsOf: () =>
    Promise.resolve(new Map([[10, { corporationId: 98_000_001, allianceId: 99_000_001 }]])),
  resolveNames: () => Promise.resolve(new Map()),
  resolveShipGroups: () => Promise.resolve(new Map()),
};

describe("GetIntelSightingsUseCase", () => {
  it("gives who the owner's kept reports saw, without clr, unnamed and old ones", async () => {
    const get = vi.fn<IntelReportRepository["get"]>(() =>
      Promise.resolve([
        kept({ time: new Date(NOW.getTime() - 31 * 60_000) }),
        kept({ status: "clear" }),
        kept({ pilots: [] }),
        kept({}),
      ]),
    );
    const useCase = new GetIntelSightingsUseCase(
      { get, put: () => Promise.resolve() },
      directory,
      () => NOW,
    );

    const sightings = await useCase.execute(owner);

    expect(get.mock.calls).toEqual([[owner]]);
    expect(sightings).toEqual([
      {
        systemId: JITA,
        observedAt: new Date(NOW.getTime() - 60_000),
        pilots: [
          {
            characterId: 10,
            corporationId: 98_000_001,
            allianceId: 99_000_001,
            oneWordName: false,
          },
          // Not known: it cannot be told whether this one is a friend.
          { characterId: 11, corporationId: null, allianceId: null, oneWordName: true },
        ],
        shipTypeIds: [587],
        count: 2,
      },
    ]);
  });

  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(INTEL_REPORT_REPOSITORY_TOKEN, {
      useValue: { get: () => Promise.resolve([]), put: () => Promise.resolve() },
    });
    container.register(INTEL_DIRECTORY_TOKEN, { useValue: directory });
    container.register(GET_INTEL_SIGHTINGS_USECASE_TOKEN, { useClass: GetIntelSightingsUseCase });

    expect(container.resolve(GET_INTEL_SIGHTINGS_USECASE_TOKEN)).toBeInstanceOf(
      GetIntelSightingsUseCase,
    );
  });
});
