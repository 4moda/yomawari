import { describe, expect, expectTypeOf, it } from "vitest";
import {
  GANG_FRIEND_SOURCE_TOKEN,
  type GangFriendSource,
  type GangViewer,
} from "./gang-friend-source.port";

describe("GangFriendSource", () => {
  it("tells the viewer's friends, also without a login, and exposes a DI token", () => {
    expectTypeOf<Parameters<GangFriendSource["friendsOf"]>>().toEqualTypeOf<
      [viewer: GangViewer | null]
    >();
    expect(typeof GANG_FRIEND_SOURCE_TOKEN).toBe("symbol");
  });
});
