import { describe, expect, it } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import {
  ANALYZE_LOCAL_USECASE_TOKEN,
  AnalyzeLocalUseCase,
} from "../../application/local/analyze-local.usecase";
import {
  LOCAL_PILOT_LOOKUP_TOKEN,
  type LocalPilotLookup,
} from "../../application/local/local-pilot-lookup.port";
import { LOCAL_MAX_PILOTS } from "@yomawari/domain/local/local-snapshot.value";
import { LOCAL_CONTROLLER_TOKEN, LocalController } from "./local.controller";

const NOW = new Date("2026-12-08T12:00:00Z");

function makeController(
  lookup: LocalPilotLookup = {
    lookupPilots: (names) =>
      Promise.resolve({
        pilots: names.map((name) => ({
          name,
          characterId: toCharacterId(90000001),
          corporationId: 98_000_001,
          allianceId: 99_000_001,
          corporationName: null,
          allianceName: null,
          ticker: null,
          securityStatus: 0.5,
          birthday: new Date("2020-01-01T00:00:00Z"),
          isNpcCorp: false,
          kills: 10,
          losses: 20,
          recentKillCount72h: 0,
          relation: "neutral",
          classification: "prey",
          reasons: ["moreLossesThanKills"],
        })),
        personalized: false,
      }),
  },
) {
  return new LocalController(new AnalyzeLocalUseCase(lookup, () => NOW));
}

describe("LocalController", () => {
  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(LOCAL_PILOT_LOOKUP_TOKEN, {
      useValue: {
        lookupPilots: () => Promise.resolve({ pilots: [], personalized: false }),
      },
    });
    container.register(ANALYZE_LOCAL_USECASE_TOKEN, { useClass: AnalyzeLocalUseCase });
    container.register(LOCAL_CONTROLLER_TOKEN, { useClass: LocalController });

    expect(container.resolve(LOCAL_CONTROLLER_TOKEN)).toBeInstanceOf(LocalController);
  });

  it("returns LocalAnalyzeResponse with ISO timestamps for valid input", async () => {
    const controller = makeController();

    expect(await controller.analyze({ text: "Alice Pilot" }, null)).toEqual({
      verdict: "safe",
      reasons: [],
      pilots: [
        {
          name: "Alice Pilot",
          characterId: 90000001,
          corporationId: 98_000_001,
          allianceId: 99_000_001,
          corporationName: null,
          allianceName: null,
          ticker: null,
          securityStatus: 0.5,
          birthday: "2020-01-01T00:00:00.000Z",
          isNpcCorp: false,
          kills: 10,
          losses: 20,
          recentKillCount72h: 0,
          relation: "neutral",
          classification: "prey",
          reasons: ["moreLossesThanKills"],
        },
      ],
      gangs: [],
      personalized: false,
      analyzedAt: "2026-12-08T12:00:00.000Z",
    });
  });

  it("rejects invalid bodies and oversized snapshots with 400 badRequest", async () => {
    const controller = makeController();

    for (const invalid of [undefined, null, "Alice", [], {}, { text: 123 }]) {
      expect(await controller.analyze(invalid, null)).toEqual({
        error: {
          code: "badRequest",
          message: "Request body must be an object with a string text field",
        },
      });
    }

    const tooMany = Array.from(
      { length: LOCAL_MAX_PILOTS + 1 },
      (_, i) => `Pilot ${String(i)}`,
    ).join("\n");
    expect(await controller.analyze({ text: tooMany }, null)).toMatchObject({
      error: { code: "badRequest" },
    });
  });
});
