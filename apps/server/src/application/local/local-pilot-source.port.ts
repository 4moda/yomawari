import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type {
  LocalRelation,
  LocalThreatClassification,
  LocalThreatReason,
} from "@yomawari/domain/local/local-assessment.value";

export interface LocalPilotProfile {
  readonly characterId: CharacterId;
  readonly name: string;
  readonly corporationId: number;
  readonly allianceId: number | null;
  readonly birthday: Date;
  readonly securityStatus: number;
  readonly isNpcCorp: boolean;
}

export interface LocalCombatRecord {
  readonly kills: number;
  readonly losses: number;
  readonly recentKillCount72h: number;
}

/** What is known about one pilot, to classify them by. */
export interface LocalThreatQuery {
  readonly relation: LocalRelation;
  readonly profile: LocalPilotProfile | null;
  readonly combatRecord: LocalCombatRecord | null;
  readonly now: Date;
}

export interface LocalThreat {
  readonly classification: LocalThreatClassification;
  readonly reasons: readonly LocalThreatReason[];
}

/** What Local needs about pilots, without coupling `local/` to `pilot/`. */
export interface LocalPilotSource {
  /** Keyed by lowercased name; names that cannot be resolved are left out. */
  resolveCharacterIds(
    names: readonly string[],
  ): Promise<ReadonlyMap<string, { readonly id: CharacterId; readonly name: string }>>;
  /** Returns `null` if the profile cannot be loaded. */
  fetchPilotProfile(characterId: CharacterId): Promise<LocalPilotProfile | null>;
  /** Returns `null` if the combat record cannot be loaded. */
  fetchCombatRecord(characterId: CharacterId): Promise<LocalCombatRecord | null>;
  assessThreat(query: LocalThreatQuery): LocalThreat;
}

export const LOCAL_PILOT_SOURCE_TOKEN = createToken<LocalPilotSource>("local.LocalPilotSource");
