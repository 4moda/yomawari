import { describe, expect, expectTypeOf, it } from "vitest";
import type { DiplomacyRelation } from "./diplomacy";
import {
  LOCAL_ANALYZE_PATH,
  LOCAL_MAX_PILOTS,
  type LocalAnalyzeRequest,
  type LocalAnalyzeResponse,
  type LocalGangMatchDto,
  type LocalPilotDto,
  type LocalVerdict,
  type LocalVerdictReason,
  type ThreatClassification,
  type ThreatReason,
} from "./local";
import type { GangCapability, GangSightingSource } from "./threat";

describe("local shared constants", () => {
  it("exports the local analyze API path and pilot limit", () => {
    expect(LOCAL_ANALYZE_PATH).toBe("/api/local/analyze");
    expect(LOCAL_MAX_PILOTS).toBe(500);
  });
});

describe("local DTO types", () => {
  it("matches the documented POST local analyze request and response shapes", () => {
    expectTypeOf<ThreatClassification>().toEqualTypeOf<"hunter" | "prey" | "unknown">();
    expectTypeOf<ThreatReason>().toEqualTypeOf<
      | "hostileStanding"
      | "lowSecurityStatus"
      | "highKillRatio"
      | "recentKills"
      | "moreLossesThanKills"
      | "youngCharacter"
      | "npcCorpLowKills"
    >();
    expectTypeOf<LocalVerdict>().toEqualTypeOf<"safe" | "caution" | "leave">();
    expectTypeOf<LocalVerdictReason>().toEqualTypeOf<
      "hostilePresent" | "hunterPresent" | "gangMemberPresent" | "unknownPilotPresent"
    >();
    expectTypeOf<LocalGangMatchDto>().toEqualTypeOf<{
      readonly gangId: string;
      readonly memberCount: number;
      readonly matchedNames: readonly string[];
      readonly lastSystemId: number;
      readonly lastSystemName: string | null;
      readonly lastSeenAt: string;
      readonly lastSource: GangSightingSource;
      readonly capabilities: readonly GangCapability[];
      readonly confidence: number;
    }>();
    expectTypeOf<LocalAnalyzeRequest>().toEqualTypeOf<{ readonly text: string }>();
    expectTypeOf<LocalPilotDto>().toEqualTypeOf<{
      readonly name: string;
      readonly characterId: number | null;
      readonly corporationId: number | null;
      readonly allianceId: number | null;
      readonly corporationName: string | null;
      readonly allianceName: string | null;
      readonly ticker: string | null;
      readonly securityStatus: number | null;
      readonly birthday: string | null;
      readonly isNpcCorp: boolean | null;
      readonly kills: number | null;
      readonly losses: number | null;
      readonly recentKillCount72h: number | null;
      readonly relation: DiplomacyRelation;
      readonly classification: ThreatClassification;
      readonly reasons: readonly ThreatReason[];
    }>();
    expectTypeOf<LocalAnalyzeResponse>().toEqualTypeOf<{
      readonly verdict: LocalVerdict;
      readonly reasons: readonly LocalVerdictReason[];
      readonly pilots: readonly LocalPilotDto[];
      readonly gangs: readonly LocalGangMatchDto[];
      readonly personalized: boolean;
      readonly analyzedAt: string;
    }>();
  });
});
