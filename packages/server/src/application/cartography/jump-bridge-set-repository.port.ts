import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { JumpBridgeSet } from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";

/**
 * Where registered Ansiblex jump bridges are kept: by OwnerId only, so a cloud store can replace
 * SQLite (ADR 0009). Asynchronous even where the local store is not, for the same reason.
 */
export interface JumpBridgeSetRepository {
  /** The JumpBridgeSet saved under the owner id, or null when not saved yet. */
  get(ownerId: OwnerId): Promise<JumpBridgeSet | null>;
  /** Saves a JumpBridgeSet under its ownerId, replacing any already there. */
  put(set: JumpBridgeSet): Promise<void>;
  /** Removes the JumpBridgeSet for the owner. Removing a missing one is not an error. */
  delete(ownerId: OwnerId): Promise<void>;
}

export const JUMP_BRIDGE_SET_REPOSITORY_TOKEN = createToken<JumpBridgeSetRepository>(
  "cartography.JumpBridgeSetRepository",
);
