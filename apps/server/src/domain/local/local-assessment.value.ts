import type { CharacterId } from "../../shared-kernel/character-id.value";
import type { SystemId } from "../../shared-kernel/system-id.value";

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
export type LocalVerdictReason =
  "hostilePresent" | "hunterPresent" | "gangMemberPresent" | "unknownPilotPresent";

/** High-threat ship capabilities reported for a gang matched in Local. */
export type LocalGangCapability =
  "interdictor" | "heavyInterdictor" | "blackOps" | "cyno" | "capital";

/** Active gang matched to one or more non-friendly pilots present in Local. */
export interface LocalGangMatch {
  readonly gangId: string;
  readonly memberCount: number;
  readonly matchedNames: readonly string[];
  readonly lastSystemId: SystemId;
  readonly lastSystemName: string | null;
  readonly lastSeenAt: Date;
  /** Where the last sighting is from. */
  readonly lastSource: "killmail" | "intel" | "local";
  readonly capabilities: readonly LocalGangCapability[];
  readonly confidence: number;
}

/** Assessed attributes for one pilot in a Local snapshot. */
export interface LocalPilotAssessment {
  readonly name: string;
  readonly characterId: CharacterId | null;
  readonly corporationId: number | null;
  readonly allianceId: number | null;
  readonly corporationName: string | null;
  readonly allianceName: string | null;
  /** Their alliance's ticker, else the corporation's; null while not known. */
  readonly ticker: string | null;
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
  readonly gangs: readonly LocalGangMatch[];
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
      corporationName: pilot.corporationName,
      allianceName: pilot.allianceName,
      ticker: pilot.ticker,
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

  const gangs = input.gangs.map((gang) => {
    if (!Number.isFinite(gang.lastSeenAt.getTime())) {
      throw new RangeError(`Gang ${gang.gangId} has an invalid lastSeenAt Date`);
    }
    return Object.freeze({
      gangId: gang.gangId,
      memberCount: gang.memberCount,
      matchedNames: Object.freeze([...new Set(gang.matchedNames)]),
      lastSystemId: gang.lastSystemId,
      lastSystemName: gang.lastSystemName,
      lastSeenAt: new Date(gang.lastSeenAt.getTime()),
      lastSource: gang.lastSource,
      capabilities: Object.freeze([...new Set(gang.capabilities)]),
      confidence: gang.confidence,
    });
  });

  return Object.freeze({
    verdict: input.verdict,
    reasons: Object.freeze([...new Set(input.reasons)]),
    pilots: Object.freeze(pilots),
    gangs: Object.freeze(gangs),
    personalized: input.personalized,
    analyzedAt: new Date(input.analyzedAt.getTime()),
  });
}
