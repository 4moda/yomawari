import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";

/** Puts off the expiry of the data saved by OwnerId (settings, jump bridges, accepted terms). */
export interface OwnedDataLifetime {
  /** The owner used the app now. Missing or already expired data stays missing. */
  extend(ownerId: OwnerId): Promise<void>;
}

/** Null where the data does not expire: the local app keeps it in a file of the user's own PC. */
export const OWNED_DATA_LIFETIME_TOKEN = createToken<OwnedDataLifetime | null>(
  "identity.OwnedDataLifetime",
);
