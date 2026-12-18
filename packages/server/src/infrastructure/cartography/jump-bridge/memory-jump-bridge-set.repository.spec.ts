import { describe, expect, it } from "vitest";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  emptyJumpBridgeSet,
  restoreJumpBridgeSet,
  type JumpBridgeSet,
} from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import { MemoryJumpBridgeSetRepository } from "./memory-jump-bridge-set.repository";

const ownerA = toOwnerId("character:90000001");
const ownerB = toOwnerId("character:90000002");

function bridgeSet(
  ownerId = ownerA,
  pairs: readonly { from: number; to: number }[] = [{ from: 30000142, to: 30004759 }],
): JumpBridgeSet {
  return restoreJumpBridgeSet(ownerId, pairs);
}

describe("MemoryJumpBridgeSetRepository", () => {
  it("gives null for an owner it does not have", async () => {
    expect(await new MemoryJumpBridgeSetRepository().get(ownerA)).toBeNull();
  });

  it("gives back the JumpBridgeSet it was given, by ownerId", async () => {
    const store = new MemoryJumpBridgeSetRepository();
    const a = bridgeSet(ownerA);
    const b = emptyJumpBridgeSet(ownerB);
    await store.put(a);
    await store.put(b);

    expect(await store.get(ownerA)).toEqual(a);
    expect(await store.get(ownerB)).toEqual(b);
  });

  it("replaces a JumpBridgeSet under the same ownerId", async () => {
    const store = new MemoryJumpBridgeSetRepository();
    await store.put(bridgeSet(ownerA));
    const updated = bridgeSet(ownerA, [{ from: 30000139, to: 30000144 }]);
    await store.put(updated);

    expect(await store.get(ownerA)).toEqual(updated);
  });

  it("deletes a JumpBridgeSet, and deleting a missing owner is not an error", async () => {
    const store = new MemoryJumpBridgeSetRepository();
    await store.put(bridgeSet(ownerA));
    await store.delete(ownerA);
    await store.delete(ownerB);

    expect(await store.get(ownerA)).toBeNull();
  });
});
