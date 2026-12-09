import { describe, expect, it } from "vitest";
import {
  createThreatAssessment,
  THREAT_CLASSIFICATIONS,
  THREAT_REASONS,
} from "./threat-assessment.value";

describe("createThreatAssessment", () => {
  it("creates a frozen ThreatAssessment with deduplicated reasons", () => {
    const assessment = createThreatAssessment({
      classification: "hunter",
      reasons: ["hostileStanding", "recentKills", "hostileStanding"],
      ruleVersion: 1,
    });

    expect(assessment).toEqual({
      classification: "hunter",
      reasons: ["hostileStanding", "recentKills"],
      ruleVersion: 1,
    });
    expect(Object.isFrozen(assessment)).toBe(true);
    expect(Object.isFrozen(assessment.reasons)).toBe(true);
  });

  it("exports all defined classifications and reasons", () => {
    expect(THREAT_CLASSIFICATIONS).toEqual(["hunter", "prey", "unknown"]);
    expect(THREAT_REASONS).toEqual([
      "hostileStanding",
      "lowSecurityStatus",
      "highKillRatio",
      "recentKills",
      "moreLossesThanKills",
      "youngCharacter",
      "npcCorpLowKills",
    ]);
  });

  it("rejects non-positive or non-integer ruleVersion", () => {
    expect(() =>
      createThreatAssessment({ classification: "unknown", reasons: [], ruleVersion: 0 }),
    ).toThrow(RangeError);
    expect(() =>
      createThreatAssessment({ classification: "unknown", reasons: [], ruleVersion: 1.5 }),
    ).toThrow(RangeError);
  });
});
