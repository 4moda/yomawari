import { describe, expectTypeOf, it } from "vitest";
import type { CharacterNameSource, NamedCharacter } from "./character-name-source.port";

describe("CharacterNameSource", () => {
  it("turns phrases into characters", () => {
    expectTypeOf<CharacterNameSource["resolveCharacters"]>().toEqualTypeOf<
      (phrases: readonly string[]) => Promise<ReadonlyMap<string, NamedCharacter>>
    >();
  });
});
