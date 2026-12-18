import { injectable } from "../../../di/injectable";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { JumpBridgeSetRepository } from "../../../application/cartography/jump-bridge-set-repository.port";
import type { JumpBridgeSet } from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";

/** JumpBridgeSet in a Map: for specs, and the reference the SQLite store must behave like. */
@injectable()
export class MemoryJumpBridgeSetRepository implements JumpBridgeSetRepository {
  private readonly items = new Map<OwnerId, JumpBridgeSet>();

  get(ownerId: OwnerId): Promise<JumpBridgeSet | null> {
    return Promise.resolve(this.items.get(ownerId) ?? null);
  }

  put(set: JumpBridgeSet): Promise<void> {
    this.items.set(set.ownerId, set);
    return Promise.resolve();
  }

  delete(ownerId: OwnerId): Promise<void> {
    this.items.delete(ownerId);
    return Promise.resolve();
  }
}
