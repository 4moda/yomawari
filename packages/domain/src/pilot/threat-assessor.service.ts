import type { CombatRecord } from "./combat-record.value";
import type { PilotProfile } from "./pilot-profile.entity";
import {
  createThreatAssessment,
  type ThreatAssessment,
  type ThreatReason,
} from "./threat-assessment.value";

/** Standing relation of a pilot relative to the viewer. */
export type PilotRelation = "friendly" | "neutral" | "hostile";

/** Current version of the ThreatAssessor rule set (docs/domain/contexts.md). */
export const THREAT_RULE_VERSION = 1;

export const HUNTER_MAX_SECURITY_STATUS = -3;
export const HUNTER_MIN_KILLS = 50;
export const HUNTER_MIN_KILL_LOSS_RATIO = 5;
export const PREY_MAX_AGE_DAYS = 90;
export const PREY_NPC_CORP_MAX_KILLS = 50;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Inputs to `assessThreat`. Missing profile or combat record is handled gracefully. */
export interface ThreatAssessmentQuery {
  readonly relation: PilotRelation;
  readonly profile: PilotProfile | null;
  readonly combatRecord: CombatRecord | null;
  readonly now?: Date;
}

/**
 * Classifies a pilot as `hunter`, `prey`, or `unknown` using v1 rules (domain service
 * `ThreatAssessor` in docs/domain/contexts.md).
 * - hunter: hostile standing, OR sec <= -3, OR (kills >= 50 && kills >= losses * 5), OR recentKillCount72h > 0
 * - prey (when not hunter): kills < losses, OR ageDays <= 90, OR (isNpcCorp && kills < 50)
 * - unknown: otherwise
 */
export function assessThreat(query: ThreatAssessmentQuery): ThreatAssessment {
  const now = query.now ?? new Date();
  if (!Number.isFinite(now.getTime())) {
    throw new RangeError("now must be a valid Date");
  }

  const hunterReasons: ThreatReason[] = [];
  if (query.relation === "hostile") {
    hunterReasons.push("hostileStanding");
  }
  if (query.profile !== null && query.profile.securityStatus <= HUNTER_MAX_SECURITY_STATUS) {
    hunterReasons.push("lowSecurityStatus");
  }
  if (query.combatRecord !== null) {
    if (
      query.combatRecord.kills >= HUNTER_MIN_KILLS &&
      query.combatRecord.kills >= query.combatRecord.losses * HUNTER_MIN_KILL_LOSS_RATIO
    ) {
      hunterReasons.push("highKillRatio");
    }
    if (query.combatRecord.recentKillCount72h > 0) {
      hunterReasons.push("recentKills");
    }
  }
  if (hunterReasons.length > 0) {
    return createThreatAssessment({
      classification: "hunter",
      reasons: hunterReasons,
      ruleVersion: THREAT_RULE_VERSION,
    });
  }

  const preyReasons: ThreatReason[] = [];
  if (query.combatRecord !== null && query.combatRecord.kills < query.combatRecord.losses) {
    preyReasons.push("moreLossesThanKills");
  }
  if (query.profile !== null) {
    const ageDays = (now.getTime() - query.profile.birthday.getTime()) / DAY_MS;
    if (ageDays <= PREY_MAX_AGE_DAYS) {
      preyReasons.push("youngCharacter");
    }
    if (
      query.profile.isNpcCorp &&
      query.combatRecord !== null &&
      query.combatRecord.kills < PREY_NPC_CORP_MAX_KILLS
    ) {
      preyReasons.push("npcCorpLowKills");
    }
  }
  if (preyReasons.length > 0) {
    return createThreatAssessment({
      classification: "prey",
      reasons: preyReasons,
      ruleVersion: THREAT_RULE_VERSION,
    });
  }

  return createThreatAssessment({
    classification: "unknown",
    reasons: [],
    ruleVersion: THREAT_RULE_VERSION,
  });
}
