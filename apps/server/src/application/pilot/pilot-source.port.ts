import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { CombatRecord } from "@yomawari/domain/pilot/combat-record.value";
import type { PilotProfile } from "@yomawari/domain/pilot/pilot-profile.entity";

/** A character resolved from its in-game name via ESI. */
export interface ResolvedCharacter {
  readonly id: CharacterId;
  readonly name: string;
}

/**
 * Resolves EVE character names to IDs and loads pilot profiles and combat records from external
 * sources (ESI + zKillboard). Implemented in infrastructure.
 */
export interface PilotSource {
  /**
   * Resolves character names to IDs. The returned map is keyed by lowercased name; names that do
   * not match an EVE character (or cannot be resolved) are omitted.
   */
  resolveCharacterIds(names: readonly string[]): Promise<ReadonlyMap<string, ResolvedCharacter>>;
  /** Returns `null` if the profile cannot be loaded. */
  fetchPilotProfile(characterId: CharacterId): Promise<PilotProfile | null>;
  /** Returns `null` if the combat record cannot be loaded. */
  fetchCombatRecord(characterId: CharacterId): Promise<CombatRecord | null>;
}

export const PILOT_SOURCE_TOKEN = createToken<PilotSource>("pilot.PilotSource");
