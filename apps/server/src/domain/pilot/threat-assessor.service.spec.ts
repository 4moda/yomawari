import { describe, expect, it } from "vitest";
import { createCombatRecord } from "./combat-record.value";
import { createPilotProfile } from "./pilot-profile.entity";
import { assessThreat, THREAT_RULE_VERSION } from "./threat-assessor.service";

const NOW = new Date("2026-12-08T12:00:00Z");

const VETERAN_PROFILE = createPilotProfile({
  characterId: 90000001,
  name: "Veteran",
  corporationId: 98_000_001,
  allianceId: 99_000_001,
  birthday: new Date("2020-01-01T00:00:00Z"),
  securityStatus: 2.5,
});

const QUIET_RECORD = createCombatRecord({ kills: 20, losses: 20, recentKillCount72h: 0 });

describe("assessThreat (v1)", () => {
  it("classifies hostile standing as hunter even without profile or combat record", () => {
    expect(
      assessThreat({ relation: "hostile", profile: null, combatRecord: null, now: NOW }),
    ).toEqual({
      classification: "hunter",
      reasons: ["hostileStanding"],
      ruleVersion: THREAT_RULE_VERSION,
    });
  });

  it("collects all matching hunter reasons (sec <= -3, high kill ratio, recent kills)", () => {
    const pirateProfile = createPilotProfile({
      characterId: 90000002,
      name: "Pirate",
      corporationId: 98_000_001,
      allianceId: null,
      birthday: new Date("2026-11-01T00:00:00Z"), // young, but hunter takes precedence over prey
      securityStatus: -3,
    });
    const record = createCombatRecord({ kills: 50, losses: 10, recentKillCount72h: 2 });

    expect(
      assessThreat({ relation: "hostile", profile: pirateProfile, combatRecord: record, now: NOW }),
    ).toEqual({
      classification: "hunter",
      reasons: ["hostileStanding", "lowSecurityStatus", "highKillRatio", "recentKills"],
      ruleVersion: THREAT_RULE_VERSION,
    });
  });

  it("requires kills >= 50 AND kills >= losses * 5 for highKillRatio", () => {
    const belowMinKills = createCombatRecord({ kills: 49, losses: 0, recentKillCount72h: 0 });
    expect(
      assessThreat({
        relation: "neutral",
        profile: VETERAN_PROFILE,
        combatRecord: belowMinKills,
        now: NOW,
      }).classification,
    ).toBe("unknown");

    const belowRatio = createCombatRecord({ kills: 50, losses: 11, recentKillCount72h: 0 });
    expect(
      assessThreat({
        relation: "neutral",
        profile: VETERAN_PROFILE,
        combatRecord: belowRatio,
        now: NOW,
      }).classification,
    ).toBe("unknown");

    const exactThreshold = createCombatRecord({ kills: 50, losses: 0, recentKillCount72h: 0 });
    expect(
      assessThreat({
        relation: "neutral",
        profile: VETERAN_PROFILE,
        combatRecord: exactThreshold,
        now: NOW,
      }),
    ).toEqual({
      classification: "hunter",
      reasons: ["highKillRatio"],
      ruleVersion: THREAT_RULE_VERSION,
    });
  });

  it("classifies prey by losses > kills, age <= 90 days, and NPC corp with kills < 50", () => {
    const youngNpc = createPilotProfile({
      characterId: 90000003,
      name: "Rookie",
      corporationId: 1_000_167,
      allianceId: null,
      birthday: new Date("2026-09-09T12:00:00Z"), // exactly 90 days before NOW
      securityStatus: 0.5,
    });
    const losingRecord = createCombatRecord({ kills: 3, losses: 10, recentKillCount72h: 0 });

    expect(
      assessThreat({
        relation: "neutral",
        profile: youngNpc,
        combatRecord: losingRecord,
        now: NOW,
      }),
    ).toEqual({
      classification: "prey",
      reasons: ["moreLossesThanKills", "youngCharacter", "npcCorpLowKills"],
      ruleVersion: THREAT_RULE_VERSION,
    });

    // NPC corp with 50+ kills (and not high ratio) is not prey.
    const oldNpc = createPilotProfile({
      characterId: 90000004,
      name: "Old Npc",
      corporationId: 1_000_167,
      allianceId: null,
      birthday: new Date("2020-01-01T00:00:00Z"),
      securityStatus: 0,
    });
    expect(
      assessThreat({
        relation: "neutral",
        profile: oldNpc,
        combatRecord: createCombatRecord({ kills: 50, losses: 50, recentKillCount72h: 0 }),
        now: NOW,
      }).classification,
    ).toBe("unknown");

    // NPC corp without combatRecord stays unknown rather than falsely assuming prey.
    expect(
      assessThreat({
        relation: "neutral",
        profile: oldNpc,
        combatRecord: null,
        now: NOW,
      }).classification,
    ).toBe("unknown");
  });

  it("returns unknown when no hunter or prey rule matches or when data is absent", () => {
    expect(
      assessThreat({
        relation: "neutral",
        profile: VETERAN_PROFILE,
        combatRecord: QUIET_RECORD,
        now: NOW,
      }),
    ).toEqual({
      classification: "unknown",
      reasons: [],
      ruleVersion: THREAT_RULE_VERSION,
    });

    expect(
      assessThreat({ relation: "neutral", profile: null, combatRecord: null, now: NOW }),
    ).toEqual({
      classification: "unknown",
      reasons: [],
      ruleVersion: THREAT_RULE_VERSION,
    });
  });

  it("rejects an invalid now Date", () => {
    expect(() =>
      assessThreat({
        relation: "neutral",
        profile: null,
        combatRecord: null,
        now: new Date(Number.NaN),
      }),
    ).toThrow(RangeError);
  });
});
