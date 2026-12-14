import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { analyzeLocalPilots } from "./local-analyzer.service";
import type { LocalGangMatch, LocalPilotAssessment } from "./local-assessment.value";

const NOW = new Date("2026-12-08T12:00:00Z");

function makePilot(
  name: string,
  relation: LocalPilotAssessment["relation"],
  classification: LocalPilotAssessment["classification"],
): LocalPilotAssessment {
  return {
    name,
    characterId: null,
    corporationId: null,
    allianceId: null,
    corporationName: null,
    allianceName: null,
    ticker: null,
    securityStatus: null,
    birthday: null,
    isNpcCorp: null,
    kills: null,
    losses: null,
    recentKillCount72h: null,
    relation,
    classification,
    reasons: [],
  };
}

describe("analyzeLocalPilots", () => {
  it("returns safe for empty list or only friendly / prey pilots", () => {
    expect(analyzeLocalPilots([], { personalized: false, analyzedAt: NOW })).toEqual({
      verdict: "safe",
      reasons: [],
      pilots: [],
      gangs: [],
      personalized: false,
      analyzedAt: NOW,
    });

    const assessment = analyzeLocalPilots(
      [
        makePilot("Ally Hunter", "friendly", "hunter"),
        makePilot("Ally Unknown", "friendly", "unknown"),
        makePilot("Neutral Prey", "neutral", "prey"),
      ],
      { personalized: true, analyzedAt: NOW },
    );
    expect(assessment.verdict).toBe("safe");
    expect(assessment.reasons).toEqual([]);
    expect(assessment.pilots.map((p) => p.name)).toEqual([
      "Neutral Prey",
      "Ally Hunter",
      "Ally Unknown",
    ]);
  });

  it("returns caution when a non-friendly unknown pilot is present without hostiles or hunters", () => {
    const assessment = analyzeLocalPilots(
      [makePilot("Rookie", "neutral", "prey"), makePilot("Mystery", "neutral", "unknown")],
      { personalized: false, analyzedAt: NOW },
    );

    expect(assessment.verdict).toBe("caution");
    expect(assessment.reasons).toEqual(["unknownPilotPresent"]);
    expect(assessment.pilots.map((p) => p.name)).toEqual(["Mystery", "Rookie"]);
  });

  it("returns leave when any hostile or non-friendly hunter is present and sorts by risk tier then name", () => {
    const assessment = analyzeLocalPilots(
      [
        makePilot("Zed Friendly", "friendly", "hunter"),
        makePilot("Beta Prey", "neutral", "prey"),
        makePilot("Charlie Unknown", "neutral", "unknown"),
        makePilot("Delta Neutral Hunter", "neutral", "hunter"),
        makePilot("Alpha Hostile", "hostile", "prey"),
      ],
      { personalized: true, analyzedAt: NOW },
    );

    expect(assessment.verdict).toBe("leave");
    expect(assessment.reasons).toEqual(["hostilePresent", "hunterPresent"]);
    expect(assessment.pilots.map((p) => p.name)).toEqual([
      "Alpha Hostile",
      "Delta Neutral Hunter",
      "Charlie Unknown",
      "Beta Prey",
      "Zed Friendly",
    ]);
  });

  it("reports hostilePresent alone when the only hostile is not classified as hunter", () => {
    const assessment = analyzeLocalPilots([makePilot("Red Prey", "hostile", "prey")], {
      personalized: true,
      analyzedAt: NOW,
    });

    expect(assessment.verdict).toBe("leave");
    expect(assessment.reasons).toEqual(["hostilePresent"]);
  });

  it("returns leave with gangMemberPresent when an active gang matches even if pilots look like prey", () => {
    const gangOlder: LocalGangMatch = {
      gangId: "gang-1",
      memberCount: 4,
      matchedNames: ["Scout One"],
      lastSystemId: toSystemId(30000142),
      lastSystemName: "Jita",
      lastSeenAt: new Date("2026-12-08T11:00:00Z"),
      lastSource: "killmail",
      capabilities: ["interdictor"],
      confidence: 0.5,
    };
    const gangNewer: LocalGangMatch = {
      gangId: "gang-2",
      memberCount: 8,
      matchedNames: ["Scout Two"],
      lastSystemId: toSystemId(30004759),
      lastSystemName: "1DQ1-A",
      lastSeenAt: new Date("2026-12-08T11:45:00Z"),
      lastSource: "killmail",
      capabilities: ["blackOps", "cyno"],
      confidence: 0.875,
    };

    const assessment = analyzeLocalPilots(
      [makePilot("Scout One", "neutral", "prey"), makePilot("Scout Two", "neutral", "prey")],
      { personalized: false, analyzedAt: NOW, gangs: [gangOlder, gangNewer] },
    );

    expect(assessment.verdict).toBe("leave");
    expect(assessment.reasons).toEqual(["gangMemberPresent"]);
    expect(assessment.gangs.map((g) => g.gangId)).toEqual(["gang-2", "gang-1"]);
  });
});
