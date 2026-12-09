import type { CharacterId } from "../../shared-kernel/character-id.value";

/** Standing relation of a pilot in Local. */
export type LocalRelation = "friendly" | "neutral" | "hostile";

/** Threat classification for a pilot in Local. */
export type LocalThreatClassification = "hunter" | "prey" | "unknown";

/** Machine-readable reasons supporting a pilot's threat classification. */
export type LocalThreatReason =
  | "hostileStanding"
  | "lowSecurityStatus"
  | "highKillRatio"
  | "recentKills"
  | "moreLossesThanKills"
  | "youngCharacter"
  | "npcCorpLowKills";

/** Overall safety verdict for a Local snapshot. */
export type LocalVerdict = "safe" | "caution" | "leave";

/** Machine-readable reasons supporting the overall Local verdict. */
export type LocalVerdictReason = "hostilePresent" | "hunterPresent" | "unknownPilotPresent";

/** Assessed attributes for one pilot in a Local snapshot. */
export interface LocalPilotAssessment {
  readonly name: string;
  readonly characterId: CharacterId | null;
  readonly corporationId: number | null;
  readonly allianceId: number | null;
  readonly securityStatus: number | null;
  readonly birthday: Date | null;
  readonly isNpcCorp: boolean | null;
  readonly kills: number | null;
  readonly losses: number | null;
  readonly recentKillCount72h: number | null;
  readonly relation: LocalRelation;
  readonly classification: LocalThreatClassification;
  readonly reasons: readonly LocalThreatReason[];
}

/** Complete Local snapshot assessment (value LocalAssessment in docs/domain/contexts.md). */
export interface LocalAssessment {
  readonly verdict: LocalVerdict;
  readonly reasons: readonly LocalVerdictReason[];
  readonly pilots: readonly LocalPilotAssessment[];
  readonly personalized: boolean;
  readonly analyzedAt: Date;
}

/** Validates timestamps and returns a deeply frozen `LocalAssessment`. */
export function createLocalAssessment(input: LocalAssessment): LocalAssessment {
  if (!Number.isFinite(input.analyzedAt.getTime())) {
    throw new RangeError("analyzedAt must be a valid Date");
  }
  const pilots = input.pilots.map((pilot) => {
    if (pilot.birthday !== null && !Number.isFinite(pilot.birthday.getTime())) {
      throw new RangeError(`Pilot ${pilot.name} has an invalid birthday Date`);
    }
    return Object.freeze({
      name: pilot.name,
      characterId: pilot.characterId,
      corporationId: pilot.corporationId,
      allianceId: pilot.allianceId,
      securityStatus: pilot.securityStatus,
      birthday: pilot.birthday === null ? null : new Date(pilot.birthday.getTime()),
      isNpcCorp: pilot.isNpcCorp,
      kills: pilot.kills,
      losses: pilot.losses,
      recentKillCount72h: pilot.recentKillCount72h,
      relation: pilot.relation,
      classification: pilot.classification,
      reasons: Object.freeze([...new Set(pilot.reasons)]),
    });
  });

  return Object.freeze({
    verdict: input.verdict,
    reasons: Object.freeze([...new Set(input.reasons)]),
    pilots: Object.freeze(pilots),
    personalized: input.personalized,
    analyzedAt: new Date(input.analyzedAt.getTime()),
  });
}
