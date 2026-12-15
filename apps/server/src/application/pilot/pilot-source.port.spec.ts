import { describe, expect, expectTypeOf, it } from "vitest";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { CombatRecord } from "@yomawari/domain/pilot/combat-record.value";
import type { PilotProfile } from "@yomawari/domain/pilot/pilot-profile.entity";
import { PILOT_SOURCE_TOKEN, type PilotSource, type ResolvedCharacter } from "./pilot-source.port";

describe("PilotSource", () => {
  it("defines async pilot resolution and lookup methods and exposes a DI token", () => {
    expectTypeOf<PilotSource["resolveCharacterIds"]>().toEqualTypeOf<
      (names: readonly string[]) => Promise<ReadonlyMap<string, ResolvedCharacter>>
    >();
    expectTypeOf<PilotSource["fetchPilotProfile"]>().toEqualTypeOf<
      (characterId: CharacterId) => Promise<PilotProfile | null>
    >();
    expectTypeOf<PilotSource["fetchCombatRecord"]>().toEqualTypeOf<
      (characterId: CharacterId) => Promise<CombatRecord | null>
    >();
    expect(typeof PILOT_SOURCE_TOKEN).toBe("symbol");
  });
});
