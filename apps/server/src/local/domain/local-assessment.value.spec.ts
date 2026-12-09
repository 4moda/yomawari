import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { createLocalAssessment, type LocalPilotAssessment } from "./local-assessment.value";

const NOW = new Date("2026-12-08T12:00:00Z");

const PILOT: LocalPilotAssessment = {
  name: "Hunter One",
  characterId: toCharacterId(90000001),
  corporationId: 98_000_001,
  allianceId: 99_000_001,
  securityStatus: -5,
  birthday: new Date("2020-01-01T00:00:00Z"),
  isNpcCorp: false,
  kills: 200,
  losses: 10,
  recentKillCount72h: 2,
  relation: "hostile",
  classification: "hunter",
  reasons: ["hostileStanding", "lowSecurityStatus", "hostileStanding"],
};

describe("createLocalAssessment", () => {
  it("freezes the assessment and pilot entries, deduplicates reasons, and clones Dates", () => {
    const analyzedAt = new Date(NOW);
    const birthday = new Date("2020-01-01T00:00:00Z");
    const assessment = createLocalAssessment({
      verdict: "leave",
      reasons: ["hostilePresent", "hunterPresent", "hostilePresent"],
      pilots: [{ ...PILOT, birthday }],
      personalized: true,
      analyzedAt,
    });

    analyzedAt.setUTCFullYear(1999);
    birthday.setUTCFullYear(1999);

    expect(assessment.verdict).toBe("leave");
    expect(assessment.reasons).toEqual(["hostilePresent", "hunterPresent"]);
    expect(assessment.analyzedAt).toEqual(NOW);
    expect(assessment.pilots[0]?.birthday).toEqual(new Date("2020-01-01T00:00:00Z"));
    expect(assessment.pilots[0]?.reasons).toEqual(["hostileStanding", "lowSecurityStatus"]);
    expect(Object.isFrozen(assessment)).toBe(true);
    expect(Object.isFrozen(assessment.pilots)).toBe(true);
    expect(Object.isFrozen(assessment.pilots[0])).toBe(true);
  });

  it("rejects invalid analyzedAt or pilot birthday Dates", () => {
    expect(() =>
      createLocalAssessment({
        verdict: "safe",
        reasons: [],
        pilots: [],
        personalized: false,
        analyzedAt: new Date(Number.NaN),
      }),
    ).toThrow(RangeError);

    expect(() =>
      createLocalAssessment({
        verdict: "safe",
        reasons: [],
        pilots: [{ ...PILOT, birthday: new Date(Number.NaN) }],
        personalized: false,
        analyzedAt: NOW,
      }),
    ).toThrow(RangeError);
  });
});
