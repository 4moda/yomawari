import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";

/**
 * The EVE owner hash of each character's last login. EVE gives another one when the character moves
 * to another EVE account. It must outlive the data saved by the same OwnerId, and never be logged.
 */
export interface CharacterOwnerRepository {
  get(ownerId: OwnerId): Promise<string | null>;
  /** Replaces any already there. */
  put(ownerId: OwnerId, ownerHash: string): Promise<void>;
  /** Removing a missing one is not an error. */
  delete(ownerId: OwnerId): Promise<void>;
}

/** Null in the local app: its data is a file of the user's own PC, out of a new owner's reach. */
export const CHARACTER_OWNER_REPOSITORY_TOKEN = createToken<CharacterOwnerRepository | null>(
  "identity.CharacterOwnerRepository",
);
