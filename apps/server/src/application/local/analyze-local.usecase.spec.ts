import { describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import {
  LocalSnapshotTooLargeError,
  LOCAL_MAX_PILOTS,
} from "@yomawari/domain/local/local-snapshot.value";
import { ANALYZE_LOCAL_USECASE_TOKEN, AnalyzeLocalUseCase } from "./analyze-local.usecase";
import {
  LOCAL_PILOT_LOOKUP_TOKEN,
  type LocalPilotLookup,
  type LocalViewerAuth,
} from "./local-pilot-lookup.port";

const NOW = new Date("2026-12-08T12:00:00Z");
const VIEWER: LocalViewerAuth = {
  characterId: toCharacterId(90000001),
  accessToken: "secret-token",
  scopes: ["esi-characters.read_contacts.v1"],
};

describe("AnalyzeLocalUseCase", () => {
  it("short-circuits empty input without calling LocalPilotLookup", async () => {
    const lookupPilots = vi.fn<LocalPilotLookup["lookupPilots"]>();
    const useCase = new AnalyzeLocalUseCase({ lookupPilots }, () => NOW);

    const result = await useCase.execute("  \n\n  ", VIEWER);

    expect(result).toEqual({
      verdict: "safe",
      reasons: [],
      pilots: [],
      gangs: [],
      personalized: false,
      analyzedAt: NOW,
    });
    expect(lookupPilots).not.toHaveBeenCalled();
  });

  it("parses names, delegates to LocalPilotLookup, and analyzes verdict", async () => {
    const lookupPilots = vi.fn<LocalPilotLookup["lookupPilots"]>(() =>
      Promise.resolve({
        pilots: [
          {
            name: "Alpha",
            characterId: toCharacterId(90000010),
            corporationId: 98_000_001,
            allianceId: null,
            corporationName: null,
            allianceName: null,
            ticker: null,
            securityStatus: -4.5,
            birthday: new Date("2020-01-01T00:00:00Z"),
            isNpcCorp: false,
            kills: 150,
            losses: 10,
            recentKillCount72h: 3,
            relation: "neutral",
            classification: "hunter",
            reasons: ["lowSecurityStatus", "highKillRatio", "recentKills"],
          },
        ],
        personalized: true,
      }),
    );
    const useCase = new AnalyzeLocalUseCase({ lookupPilots }, () => NOW);

    const result = await useCase.execute("Alpha\nalpha\n", VIEWER);

    expect(lookupPilots).toHaveBeenCalledWith(["Alpha"], VIEWER, NOW);
    expect(result.verdict).toBe("leave");
    expect(result.reasons).toEqual(["hunterPresent"]);
    expect(result.personalized).toBe(true);
    expect(result.analyzedAt).toEqual(NOW);
  });

  it("propagates LocalSnapshotTooLargeError when more than LOCAL_MAX_PILOTS unique names are pasted", async () => {
    const lookupPilots = vi.fn<LocalPilotLookup["lookupPilots"]>();
    const useCase = new AnalyzeLocalUseCase({ lookupPilots }, () => NOW);
    const text = Array.from({ length: LOCAL_MAX_PILOTS + 1 }, (_, i) => `Pilot ${String(i)}`).join(
      "\n",
    );

    await expect(useCase.execute(text, null)).rejects.toThrow(LocalSnapshotTooLargeError);
    expect(lookupPilots).not.toHaveBeenCalled();
  });

  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(LOCAL_PILOT_LOOKUP_TOKEN, {
      useValue: {
        lookupPilots: () => Promise.resolve({ pilots: [], personalized: false }),
      },
    });
    container.register(ANALYZE_LOCAL_USECASE_TOKEN, { useClass: AnalyzeLocalUseCase });

    expect(container.resolve(ANALYZE_LOCAL_USECASE_TOKEN)).toBeInstanceOf(AnalyzeLocalUseCase);
  });
});
