import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";

export interface NamedCharacter {
  readonly id: CharacterId;
  /** As the game writes it. */
  readonly name: string;
}

/** Tells which phrases of intel lines are character names. */
export interface CharacterNameSource {
  /**
   * The characters among the phrases, keyed by the phrase in lower case. Never rejects, and takes
   * a bounded time: what could not be asked is left out, as if it were no character.
   */
  resolveCharacters(phrases: readonly string[]): Promise<ReadonlyMap<string, NamedCharacter>>;
}

export const CHARACTER_NAME_SOURCE_TOKEN = createToken<CharacterNameSource>(
  "intel.CharacterNameSource",
);
