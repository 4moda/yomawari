import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { ownerIdForCharacter } from "../../shared-kernel/owner-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import type { KeptReport } from "../../domain/intel/intel-board.service";
import type { PlacedReport } from "../../domain/intel/intel-report.value";
import { GetIntelReportsUseCase } from "./get-intel-reports.usecase";

const owner = ownerIdForCharacter(toCharacterId(1));
const now = new Date("2026-01-02T03:00:00Z");

// Every name here is made up.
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

const CHARACTERS = new Map([
  ["some pilot", { id: toCharacterId(11), name: "Some Pilot" }],
  ["good friend", { id: toCharacterId(12), name: "Good Friend" }],
]);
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
    { resolveCharacters: () => Promise.resolve(CHARACTERS) },
    {
      affiliationsOf: () => Promise.resolve(affiliations),
      resolveNames: (ids) => Promise.resolve(new Map(ids.map((id) => [id, `Name ${String(id)}`]))),
      resolveShipGroups: () => Promise.resolve(new Map([[2, 25]])),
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
      kept(1, { pilots: ["some pilot", "Good Friend", "Some Pilot"], shipTypeIds: [2, 3, 2] }),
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
        friendly: false,
      },
      expect.objectContaining({ name: "Good Friend", allianceName: "Name 900", friendly: true }),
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
    const useCase = setup([kept(1, { pilots: ["Some Pilot"] })], new Map());

    const result = await useCase.execute(owner, null, 10);

    expect(result.personalized).toBe(false);
    expect(result.reports[0]?.pilots[0]).toMatchObject({ corporationId: null, friendly: false });
  });
});
