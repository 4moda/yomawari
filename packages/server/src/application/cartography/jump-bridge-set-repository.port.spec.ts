import { describe, expect, expectTypeOf, it } from "vitest";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { JumpBridgeSet } from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import {
  JUMP_BRIDGE_SET_REPOSITORY_TOKEN,
  type JumpBridgeSetRepository,
} from "./jump-bridge-set-repository.port";

describe("JumpBridgeSetRepository", () => {
  it("gets, puts and deletes by ownerId only, asynchronously", () => {
    expectTypeOf<JumpBridgeSetRepository["get"]>().toEqualTypeOf<
      (ownerId: OwnerId) => Promise<JumpBridgeSet | null>
    >();
    expectTypeOf<JumpBridgeSetRepository["put"]>().toEqualTypeOf<
      (set: JumpBridgeSet) => Promise<void>
    >();
    expectTypeOf<JumpBridgeSetRepository["delete"]>().toEqualTypeOf<
      (ownerId: OwnerId) => Promise<void>
    >();
    expect(typeof JUMP_BRIDGE_SET_REPOSITORY_TOKEN).toBe("symbol");
  });
});
