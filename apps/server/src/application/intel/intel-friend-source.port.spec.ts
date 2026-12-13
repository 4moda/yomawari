import { describe, expectTypeOf, it } from "vitest";
import type { IntelFriendCheck, IntelFriendSource, IntelViewer } from "./intel-friend-source.port";

describe("IntelFriendSource", () => {
  it("tells the viewer's friends", () => {
    expectTypeOf<IntelFriendSource["friendsOf"]>().toEqualTypeOf<
      (viewer: IntelViewer | null) => Promise<IntelFriendCheck>
    >();
  });
});
