import { describe, expect, expectTypeOf, it } from "vitest";
import {
  FRIEND_SOURCE_TOKEN,
  type FriendCheck,
  type FriendSource,
  type ViewerAuth,
} from "./friend-source.port";

describe("FriendSource", () => {
  it("answers for a viewer or for nobody, and exposes a DI token", () => {
    expectTypeOf<FriendSource["friendsOf"]>().toEqualTypeOf<
      (viewer: ViewerAuth | null) => Promise<FriendCheck>
    >();
    expect(typeof FRIEND_SOURCE_TOKEN).toBe("symbol");
  });
});
