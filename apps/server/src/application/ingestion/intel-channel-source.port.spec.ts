import { describe, expectTypeOf, it } from "vitest";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import type { IntelChannelSource } from "./intel-channel-source.port";

describe("IntelChannelSource", () => {
  it("gives a character's channel names", () => {
    expectTypeOf<IntelChannelSource["channelsOf"]>().toEqualTypeOf<
      (characterId: CharacterId) => Promise<readonly string[]>
    >();
  });
});
