import { injectable } from "../../../di/injectable";
import type { TermsAcceptanceRepository } from "../../../application/identity/terms-acceptance-repository.port";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { TermsAcceptance } from "@yomawari/shared/domain/identity/terms-acceptance.entity";

/** Accepted terms in a Map: for specs, and the reference the SQLite store must behave like. */
@injectable()
export class MemoryTermsAcceptanceRepository implements TermsAcceptanceRepository {
  private readonly items = new Map<OwnerId, TermsAcceptance>();

  get(ownerId: OwnerId): Promise<TermsAcceptance | null> {
    return Promise.resolve(this.items.get(ownerId) ?? null);
  }

  put(acceptance: TermsAcceptance): Promise<void> {
    this.items.set(acceptance.ownerId, acceptance);
    return Promise.resolve();
  }

  delete(ownerId: OwnerId): Promise<void> {
    this.items.delete(ownerId);
    return Promise.resolve();
  }
}
