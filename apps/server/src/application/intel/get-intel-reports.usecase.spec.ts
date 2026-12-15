import { describe, expect, it } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/domain/shared-kernel/owner-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { KeptReport } from "@yomawari/domain/intel/intel-board.service";
import type { PlacedReport } from "@yomawari/domain/intel/intel-report.value";
import { GetIntelReportsUseCase } from "./get-intel-reports.usecase";

const owner = ownerIdForCharacter(toCharacterId(1));
const now = new Date("2026-01-02T03:00:00Z");

// Every name here is made up.
const somePilot = { id: toCharacterId(11), name: "Some Pilot" };
const goodFriend = { id: toCharacterId(12), name: "Good Friend" };
const kept = (minutesAgo: number, part: Partial<PlacedReport> = {}): KeptReport => ({
  scope: "private",
  report: {
    time: new Date(now.getTime() - minutesAgo * 60_000),
    systemId: toSystemId(30000001),
    gateSystemId: null,
    status: "sighting",
    pilots: [],
    shipTypeIds: [],
    count: null,
    notes: [],
    ...part,
  },
});

const AFFILIATIONS = new Map([
  [11, { corporationId: 111, allianceId: null }],
  [12, { corporationId: 112, allianceId: 900 }],
]);

function setup(reports: readonly KeptReport[], affiliations = AFFILIATIONS) {
  return new GetIntelReportsUseCase(
    {
      get: (ownerId) => Promise.resolve(ownerId === owner ? reports : []),
      put: () => Promise.resolve(),
    },
    {
      affiliationsOf: () => Promise.resolve(affiliations),
      resolveNames: (ids) => Promise.resolve(new Map(ids.map((id) => [id, `Name ${String(id)}`]))),
      resolveShipGroups: () => Promise.resolve(new Map([[2, 25]])),
      knownTickers: () => new Map([[900, "PALS"]]),
    },
    {
      friendsOf: () =>
        Promise.resolve({
          relationOf: ({ allianceId }) => (allianceId === 900 ? "friendly" : "neutral"),
          personalized: true,
        }),
    },
    () => now,
  );
}

describe("GetIntelReportsUseCase", () => {
  it("gives the owner's reports of the last minutes, newest first, with friends told apart", async () => {
    const useCase = setup([
      kept(20),
      kept(8, { status: "clear" }),
      kept(1, { pilots: [somePilot, goodFriend, somePilot], shipTypeIds: [2, 3, 2] }),
    ]);

    const result = await useCase.execute(owner, null, 10);

    expect(result.reports.map((r) => r.status)).toEqual(["sighting", "clear"]);
    expect(result.reports[0]?.pilots).toEqual([
      {
        characterId: 11,
        name: "Some Pilot",
        corporationId: 111,
        corporationName: "Name 111",
        allianceId: null,
        allianceName: null,
        ticker: null,
        friendly: false,
      },
      expect.objectContaining({
        name: "Good Friend",
        allianceName: "Name 900",
        ticker: "PALS",
        friendly: true,
      }),
    ]);
    expect(result.reports[0]?.ships).toEqual([
      { shipTypeId: 2, shipGroupId: 25, shipName: "Name 2", count: 2 },
      { shipTypeId: 3, shipGroupId: null, shipName: "Name 3", count: 1 },
    ]);
    expect(result).toMatchObject({ personalized: true, observedAt: now });
  });

  it("gives another owner nothing", async () => {
    const useCase = setup([kept(1)]);

    const result = await useCase.execute(ownerIdForCharacter(toCharacterId(2)), null, 30);

    expect(result.reports).toEqual([]);
  });

  it("says friends may be missed when an affiliation is not known", async () => {
    const useCase = setup([kept(1, { pilots: [somePilot] })], new Map());

    const result = await useCase.execute(owner, null, 10);

    expect(result.personalized).toBe(false);
    expect(result.reports[0]?.pilots[0]).toMatchObject({ corporationId: null, friendly: false });
  });
});
