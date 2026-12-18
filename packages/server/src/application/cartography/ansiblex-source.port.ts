import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";

export const ANSIBLEX_SCOPES = [
  "esi-search.search_structures.v1",
  "esi-universe.read_structures.v1",
] as const;

export interface AnsiblexStructure {
  readonly systemId: number;
  readonly name: string;
}

export interface AnsiblexSource {
  find(characterId: CharacterId, accessToken: string): Promise<readonly AnsiblexStructure[]>;
}

export const ANSIBLEX_SOURCE_TOKEN = createToken<AnsiblexSource>("cartography.AnsiblexSource");
