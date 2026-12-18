import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { createToken } from "../../di/token";

export interface PilotProfileData {
  readonly characterId: CharacterId;
  readonly name: string;
  readonly corporationId: number;
  readonly allianceId: number | null;
  readonly birthday: Date;
  readonly securityStatus: number;
  readonly isNpcCorp: boolean;
}

/** Reads a profile, distinguishing unknown characters from upstream failures. */
export interface PilotProfileSource {
  resolveCharacterIds(
    names: readonly string[],
    strict?: boolean,
  ): Promise<ReadonlyMap<string, { readonly id: CharacterId; readonly name: string }>>;
  fetchPilotProfileStrict(characterId: CharacterId): Promise<PilotProfileData | null>;
}

export const PILOT_PROFILE_SOURCE_TOKEN = createToken<PilotProfileSource>(
  "diplomacy.PilotProfileSource",
);
