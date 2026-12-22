import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { TermsAcceptance } from "@yomawari/shared/domain/identity/terms-acceptance.entity";

/** Where the last accepted terms are kept: by OwnerId only (ADR 0009). */
export interface TermsAcceptanceRepository {
  /** What the owner accepted last, or null. */
  get(ownerId: OwnerId): Promise<TermsAcceptance | null>;
  /** Saves it under its ownerId, replacing any already there. */
  put(acceptance: TermsAcceptance): Promise<void>;
  /** Removing a missing one is not an error. */
  delete(ownerId: OwnerId): Promise<void>;
}

export const TERMS_ACCEPTANCE_REPOSITORY_TOKEN = createToken<TermsAcceptanceRepository>(
  "identity.TermsAcceptanceRepository",
);
