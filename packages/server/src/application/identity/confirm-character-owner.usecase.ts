import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { CharacterOwnerRepository } from "./character-owner-repository.port";
import type { DeleteSavedDataUseCase, SessionEndHooks } from "./delete-saved-data.usecase";

/** At a login, removes what the character's previous owner left before the new owner can see it. */
export class ConfirmCharacterOwnerUseCase {
  constructor(
    private readonly owners: CharacterOwnerRepository,
    private readonly savedData: Pick<DeleteSavedDataUseCase, "deleteAllOf">,
  ) {}

  /** The login may only go on once this resolves. After a rejection, the next login starts over. */
  async confirm(
    characterId: CharacterId,
    ownerHash: string | undefined,
    hooks: SessionEndHooks = {},
  ): Promise<void> {
    if (ownerHash === undefined) {
      // Not a sign of a transfer, so nothing is deleted, and what is recorded stays.
      console.warn("EVE SSO gave no owner hash (event=owner_hash_missing)");
      return;
    }
    const ownerId = ownerIdForCharacter(characterId);
    const known = await this.owners.get(ownerId);
    // None is known at the first login, and for data saved before this check existed.
    if (known !== null && known !== ownerHash) {
      await this.savedData.deleteAllOf(characterId, hooks);
      console.log("Saved data of a previous owner deleted (event=character_owner_changed)");
    }
    // Only now: as long as the old hash is there, a deletion that failed halfway runs again.
    await this.owners.put(ownerId, ownerHash);
  }
}
