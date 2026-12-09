/** Threat classification buckets (value ThreatAssessment in docs/domain/contexts.md). */
export const THREAT_CLASSIFICATIONS = ["hunter", "prey", "unknown"] as const;
export type ThreatClassification = (typeof THREAT_CLASSIFICATIONS)[number];

/** Machine-readable reasons supporting a pilot's `ThreatClassification`. */
export const THREAT_REASONS = [
  "hostileStanding",
  "lowSecurityStatus",
  "highKillRatio",
  "recentKills",
  "moreLossesThanKills",
  "youngCharacter",
  "npcCorpLowKills",
] as const;
export type ThreatReason = (typeof THREAT_REASONS)[number];

/** Unvalidated input for creating a `ThreatAssessment`. */
export interface ThreatAssessmentInput {
  readonly classification: ThreatClassification;
  readonly reasons: readonly ThreatReason[];
  readonly ruleVersion: number;
}

/** Assessed threat classification for a single pilot, with reasons and rule version. */
export interface ThreatAssessment {
  readonly classification: ThreatClassification;
  readonly reasons: readonly ThreatReason[];
  readonly ruleVersion: number;
}

/** Validates invariants, deduplicates reasons while preserving order, and returns a frozen copy. */
export function createThreatAssessment(input: ThreatAssessmentInput): ThreatAssessment {
  if (!Number.isSafeInteger(input.ruleVersion) || input.ruleVersion <= 0) {
    throw new RangeError(
      `ruleVersion must be a positive integer, got ${String(input.ruleVersion)}`,
    );
  }
  const uniqueReasons = [...new Set(input.reasons)];
  return Object.freeze({
    classification: input.classification,
    reasons: Object.freeze(uniqueReasons),
    ruleVersion: input.ruleVersion,
  });
}
