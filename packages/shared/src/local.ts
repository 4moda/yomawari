import type { DiplomacyRelation } from "./diplomacy";
import type { GangCapability, GangSightingSource } from "./threat";

/**
 * Path of the local chat analysis endpoint.
 * POST accepts `{ text: string }` (newline-separated pilot names pasted from EVE Local) and
 * returns a `LocalAnalyzeResponse` with per-pilot assessments and an overall verdict.
 * Errors: ApiErrorResponse (api-error.ts).
 */
export const LOCAL_ANALYZE_PATH = "/api/local/analyze";

/** Maximum unique pilot names accepted in one local analysis request. */
export const LOCAL_MAX_PILOTS = 500;

/** Pilot threat classification produced by Pilot v1 rules. */
export type ThreatClassification = "hunter" | "prey" | "unknown";

/** Machine-readable reason codes behind a pilot's `ThreatClassification`. */
export type ThreatReason =
  | "hostileStanding"
  | "lowSecurityStatus"
  | "highKillRatio"
  | "recentKills"
  | "moreLossesThanKills"
  | "youngCharacter"
  | "npcCorpLowKills";

/** Overall safety verdict for a local snapshot. */
export type LocalVerdict = "safe" | "caution" | "leave";

/** Machine-readable reason codes behind a `LocalVerdict`. */
export type LocalVerdictReason =
  "hostilePresent" | "hunterPresent" | "gangMemberPresent" | "unknownPilotPresent";

/** Summary of an active gang matched to pilots present in Local. */
export interface LocalGangMatchDto {
  readonly gangId: string;
  readonly memberCount: number;
  readonly matchedNames: readonly string[];
  readonly lastSystemId: number;
  readonly lastSystemName: string | null;
  /** UTC ISO 8601 timestamp of the gang's most recent sighting. */
  readonly lastSeenAt: string;
  /** Where that sighting is from: "intel" is what a channel said, not a record. */
  readonly lastSource: GangSightingSource;
  readonly capabilities: readonly GangCapability[];
  readonly confidence: number;
}

/** Assessed local pilot returned by `POST /api/local/analyze`. */
export interface LocalPilotDto {
  readonly name: string;
  readonly characterId: number | null;
  readonly corporationId: number | null;
  readonly allianceId: number | null;
  readonly corporationName: string | null;
  readonly allianceName: string | null;
  /** Their alliance's ticker, else the corporation's; null while not known. */
  readonly ticker: string | null;
  readonly securityStatus: number | null;
  /** UTC ISO 8601 character creation timestamp, or null when profile lookup failed. */
  readonly birthday: string | null;
  readonly isNpcCorp: boolean | null;
  readonly kills: number | null;
  readonly losses: number | null;
  readonly recentKillCount72h: number | null;
  readonly relation: DiplomacyRelation;
  readonly classification: ThreatClassification;
  readonly reasons: readonly ThreatReason[];
}

/** Body of `POST /api/local/analyze`. */
export interface LocalAnalyzeRequest {
  readonly text: string;
}

/** Response body of `POST /api/local/analyze`. */
export interface LocalAnalyzeResponse {
  readonly verdict: LocalVerdict;
  readonly reasons: readonly LocalVerdictReason[];
  readonly pilots: readonly LocalPilotDto[];
  readonly gangs: readonly LocalGangMatchDto[];
  readonly personalized: boolean;
  /** UTC ISO 8601 timestamp when the snapshot was analyzed. */
  readonly analyzedAt: string;
}
