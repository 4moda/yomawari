import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { LocalActiveGang } from "@yomawari/domain/local/gang-matcher.service";
import {
  LOCAL_AFFILIATION_SOURCE_TOKEN,
  type LocalAffiliationSource,
} from "./local-affiliation-source.port";
import { LOCAL_GANG_SOURCE_TOKEN, type LocalGangSource } from "./local-gang-source.port";
import { LOCAL_PILOT_LOOKUP_TOKEN, type LocalViewerAuth } from "./local-pilot-lookup.port";
import { LOCAL_PILOT_SOURCE_TOKEN, type LocalPilotSource } from "./local-pilot-source.port";
import {
  LOCAL_RELATION_SOURCE_TOKEN,
  type LocalRelationSource,
} from "./local-relation-source.port";
import { LookupLocalPilotsUseCase } from "./lookup-local-pilots.usecase";

const NOW = new Date("2026-12-08T12:00:00Z");
const VIEWER: LocalViewerAuth = {
  characterId: toCharacterId(90000001),
  accessToken: "secret-token",
  scopes: [],
};
const PROFILE = {
  characterId: toCharacterId(90000010),
  name: "Scout",
  corporationId: 98_000_001,
  allianceId: 99_000_001,
  birthday: new Date("2020-01-01T00:00:00Z"),
  securityStatus: -4.5,
  isNpcCorp: false,
};
const GANG: LocalActiveGang = {
  id: "gang-90000010",
  members: [toCharacterId(90000010)],
  memberCount: 3,
  lastSystemId: toSystemId(30000142),
  lastSystemName: "Jita",
  lastSeenAt: new Date("2026-12-08T11:00:00Z"),
  lastSource: "killmail",
  capabilities: [],
  confidence: 0.5,
};

/** Every name resolves to the scout except "Ghost"; the viewer takes everyone as hostile. */
function setUp(personalized = true) {
  const pilotSource = {
    resolveCharacterIds: vi.fn<LocalPilotSource["resolveCharacterIds"]>((names) =>
      Promise.resolve(
        new Map(
          names
            .filter((name) => name !== "Ghost")
            .map((name) => [name.toLowerCase(), { id: PROFILE.characterId, name: "Scout" }]),
        ),
      ),
    ),
    fetchPilotProfile: vi.fn<LocalPilotSource["fetchPilotProfile"]>(() => Promise.resolve(PROFILE)),
    fetchCombatRecord: vi.fn<LocalPilotSource["fetchCombatRecord"]>(() =>
      Promise.resolve({ kills: 5, losses: 2, recentKillCount72h: 1 }),
    ),
    assessThreat: vi.fn<LocalPilotSource["assessThreat"]>(() => ({
      classification: "hunter",
      reasons: ["recentKills"],
    })),
  };
  const relationOf = vi.fn(() => "hostile" as const);
  const relationsOf = vi.fn<LocalRelationSource["relationsOf"]>(() =>
    Promise.resolve({ relationOf, personalized }),
  );
  const fetchActiveGangs = vi.fn<LocalGangSource["fetchActiveGangs"]>(() =>
    Promise.resolve([GANG]),
  );
  const affiliationsOf = vi.fn<LocalAffiliationSource["affiliationsOf"]>(() =>
    Promise.resolve({
      names: new Map([
        [98_000_001, "Some Corp"],
        [99_000_001, "Some Alliance"],
      ]),
      tickers: new Map([[99_000_001, "SOME"]]),
    }),
  );
  const useCase = new LookupLocalPilotsUseCase(
    pilotSource,
    { relationsOf },
    { fetchActiveGangs },
    { affiliationsOf },
  );
  return { useCase, pilotSource, relationOf, relationsOf, fetchActiveGangs, affiliationsOf };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LookupLocalPilotsUseCase", () => {
  it("assesses the pilots with the viewer's relations and matches the gangs", async () => {
    const { useCase, pilotSource, relationOf, relationsOf, fetchActiveGangs } = setUp();

    const result = await useCase.lookupPilots(["scout"], VIEWER, NOW);

    expect(relationsOf).toHaveBeenCalledWith(VIEWER);
    expect(relationOf).toHaveBeenCalledWith({
      characterId: PROFILE.characterId,
      corporationId: 98_000_001,
      allianceId: 99_000_001,
    });
    expect(pilotSource.assessThreat).toHaveBeenCalledWith({
      relation: "hostile",
      profile: PROFILE,
      combatRecord: { kills: 5, losses: 2, recentKillCount72h: 1 },
      now: NOW,
    });
    expect(result).toEqual({
      personalized: true,
      pilots: [
        {
          name: "Scout",
          characterId: PROFILE.characterId,
          corporationId: 98_000_001,
          allianceId: 99_000_001,
          corporationName: "Some Corp",
          allianceName: "Some Alliance",
          ticker: "SOME",
          securityStatus: -4.5,
          birthday: PROFILE.birthday,
          isNpcCorp: false,
          kills: 5,
          losses: 2,
          recentKillCount72h: 1,
          relation: "hostile",
          classification: "hunter",
          reasons: ["recentKills"],
        },
      ],
      gangs: [expect.objectContaining({ gangId: "gang-90000010", matchedNames: ["Scout"] })],
    });
    // The gangs are asked for as this viewer, whose intel may add to them.
    expect(fetchActiveGangs).toHaveBeenCalledWith(VIEWER);
  });

  it("asks for the names and tickers once, for all pilots together", async () => {
    const { useCase, affiliationsOf } = setUp();

    await useCase.lookupPilots(["One", "Two", "Ghost"], VIEWER, NOW);

    expect(affiliationsOf.mock.calls).toEqual([[[98_000_001], [99_000_001]]]);
  });

  it("takes an unresolved name as neutral and loads nothing about it", async () => {
    const { useCase, pilotSource, relationOf } = setUp();

    const { pilots } = await useCase.lookupPilots(["Ghost"], VIEWER, NOW);

    expect(pilots).toMatchObject([
      { name: "Ghost", characterId: null, relation: "neutral", kills: null },
    ]);
    expect(pilotSource.assessThreat).toHaveBeenCalledWith({
      relation: "neutral",
      profile: null,
      combatRecord: null,
      now: NOW,
    });
    expect(pilotSource.fetchPilotProfile).not.toHaveBeenCalled();
    expect(relationOf).not.toHaveBeenCalled();
  });

  it("takes everyone as neutral when the relations are not personalized", async () => {
    const { useCase, relationOf } = setUp(false);

    const result = await useCase.lookupPilots(["Scout"], null, NOW);

    expect(result.personalized).toBe(false);
    expect(result.pilots[0]?.relation).toBe("neutral");
    expect(relationOf).not.toHaveBeenCalled();
  });

  it("keeps the resolved name of a pilot without a profile", async () => {
    const { useCase, pilotSource } = setUp();
    pilotSource.fetchPilotProfile.mockResolvedValueOnce(null);

    const { pilots } = await useCase.lookupPilots(["scout"], VIEWER, NOW);

    expect(pilots).toMatchObject([{ name: "Scout", corporationId: null, birthday: null }]);
  });

  it("answers without gangs when the gangs cannot be loaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { useCase, fetchActiveGangs } = setUp();
    fetchActiveGangs.mockRejectedValueOnce(new Error("no data"));

    const result = await useCase.lookupPilots(["Scout"], VIEWER, NOW);

    expect(result.gangs).toEqual([]);
    expect(result.pilots).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith("Could not load active gangs for local analysis: no data");
  });

  it("looks up no more than 10 pilots at once, keeping the order of the names", async () => {
    const { useCase, pilotSource } = setUp();
    let running = 0;
    let most = 0;
    pilotSource.fetchPilotProfile.mockImplementation(async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
      return null;
    });
    const names = Array.from({ length: 25 }, (_, i) => (i === 3 ? "Ghost" : `Pilot ${String(i)}`));

    const { pilots } = await useCase.lookupPilots(names, VIEWER, NOW);

    expect(most).toBe(10);
    expect(pilots.map((p) => p.characterId === null)).toEqual(names.map((n) => n === "Ghost"));
  });

  it("resolves through the DI container via its token", () => {
    const { pilotSource, relationsOf, fetchActiveGangs, affiliationsOf } = setUp();
    const container = new Container();
    container.register(LOCAL_PILOT_SOURCE_TOKEN, { useValue: pilotSource });
    container.register(LOCAL_RELATION_SOURCE_TOKEN, { useValue: { relationsOf } });
    container.register(LOCAL_GANG_SOURCE_TOKEN, { useValue: { fetchActiveGangs } });
    container.register(LOCAL_AFFILIATION_SOURCE_TOKEN, { useValue: { affiliationsOf } });
    container.register(LOCAL_PILOT_LOOKUP_TOKEN, { useClass: LookupLocalPilotsUseCase });

    expect(container.resolve(LOCAL_PILOT_LOOKUP_TOKEN)).toBeInstanceOf(LookupLocalPilotsUseCase);
  });
});
