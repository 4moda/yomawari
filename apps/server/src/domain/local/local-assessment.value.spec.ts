import { describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createLocalAssessment, type LocalPilotAssessment } from "./local-assessment.value";

const NOW = new Date("2026-12-08T12:00:00Z");

const PILOT: LocalPilotAssessment = {
  name: "Hunter One",
  characterId: toCharacterId(90000001),
  corporationId: 98_000_001,
  allianceId: 99_000_001,
  corporationName: null,
  allianceName: null,
  ticker: null,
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
  it("freezes the assessment, pilots, and matched gangs, deduplicates reasons, and clones Dates", () => {
    const analyzedAt = new Date(NOW);
    const birthday = new Date("2020-01-01T00:00:00Z");
    const lastSeenAt = new Date("2026-12-08T11:30:00Z");
    const assessment = createLocalAssessment({
      verdict: "leave",
      reasons: ["hostilePresent", "hunterPresent", "gangMemberPresent", "hostilePresent"],
      pilots: [{ ...PILOT, birthday }],
      gangs: [
        {
          gangId: "gang-1",
          memberCount: 5,
          matchedNames: ["Hunter One", "Hunter One"],
          lastSystemId: toSystemId(30000142),
          lastSystemName: "Jita",
          lastSeenAt,
          lastSource: "killmail",
          capabilities: ["interdictor", "interdictor"],
          confidence: 0.75,
        },
      ],
      personalized: true,
      analyzedAt,
    });

    analyzedAt.setUTCFullYear(1999);
    birthday.setUTCFullYear(1999);
    lastSeenAt.setUTCFullYear(1999);

    expect(assessment.verdict).toBe("leave");
    expect(assessment.reasons).toEqual(["hostilePresent", "hunterPresent", "gangMemberPresent"]);
    expect(assessment.analyzedAt).toEqual(NOW);
    expect(assessment.pilots[0]?.birthday).toEqual(new Date("2020-01-01T00:00:00Z"));
    expect(assessment.pilots[0]?.reasons).toEqual(["hostileStanding", "lowSecurityStatus"]);
    expect(assessment.gangs).toEqual([
      {
        gangId: "gang-1",
        memberCount: 5,
        matchedNames: ["Hunter One"],
        lastSystemId: toSystemId(30000142),
        lastSystemName: "Jita",
        lastSeenAt: new Date("2026-12-08T11:30:00Z"),
        lastSource: "killmail",
        capabilities: ["interdictor"],
        confidence: 0.75,
      },
    ]);
    expect(Object.isFrozen(assessment)).toBe(true);
    expect(Object.isFrozen(assessment.pilots)).toBe(true);
    expect(Object.isFrozen(assessment.pilots[0])).toBe(true);
    expect(Object.isFrozen(assessment.gangs)).toBe(true);
    expect(Object.isFrozen(assessment.gangs[0])).toBe(true);
  });

  it("rejects invalid analyzedAt, pilot birthday, or gang lastSeenAt Dates", () => {
    expect(() =>
      createLocalAssessment({
        verdict: "safe",
        reasons: [],
        pilots: [],
        gangs: [],
        personalized: false,
        analyzedAt: new Date(Number.NaN),
      }),
    ).toThrow(RangeError);

    expect(() =>
      createLocalAssessment({
        verdict: "safe",
        reasons: [],
        pilots: [{ ...PILOT, birthday: new Date(Number.NaN) }],
        gangs: [],
        personalized: false,
        analyzedAt: NOW,
      }),
    ).toThrow(RangeError);

    expect(() =>
      createLocalAssessment({
        verdict: "leave",
        reasons: ["gangMemberPresent"],
        pilots: [],
        gangs: [
          {
            gangId: "gang-1",
            memberCount: 3,
            matchedNames: ["Hunter One"],
            lastSystemId: toSystemId(30000142),
            lastSystemName: "Jita",
            lastSeenAt: new Date(Number.NaN),
            lastSource: "killmail",
            capabilities: [],
            confidence: 1,
          },
        ],
        personalized: false,
        analyzedAt: NOW,
      }),
    ).toThrow(RangeError);
  });
});
