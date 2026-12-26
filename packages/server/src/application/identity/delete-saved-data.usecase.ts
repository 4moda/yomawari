import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import {
  ownerIdForCharacter,
  type OwnerId,
} from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  LINKED_CHARACTERS_USECASE_TOKEN,
  type LinkedCharactersUseCase,
} from "./linked-characters.usecase";
import { SESSION_REPOSITORY_TOKEN, type SessionRepository } from "./session-repository.port";
import { SESSION_USECASE_TOKEN, type SessionUseCase } from "./session.usecase";

/** One kind of data kept by OwnerId; each context's repository already has this method. */
export interface OwnedDataStore {
  delete(ownerId: OwnerId): Promise<void>;
}

/** What else must happen for each session that ends (its live connection, say). */
export interface SessionEndHooks {
  readonly onEnd?: ((id: SessionId) => void) | undefined;
  readonly afterRemoved?: ((id: SessionId) => Promise<void>) | undefined;
}

/** Every store of a character's own data except the sessions, in the order they are deleted. */
export const OWNED_DATA_STORES_TOKEN = createToken<readonly OwnedDataStore[]>(
  "identity.OwnedDataStores",
);

/** Deletes what the server keeps for a character, and logs it out everywhere. */
@injectable()
export class DeleteSavedDataUseCase {
  constructor(
    @inject(SESSION_USECASE_TOKEN)
    private readonly sessions: Pick<SessionUseCase, "current" | "logOutById">,
    @inject(SESSION_REPOSITORY_TOKEN)
    private readonly stored: Pick<SessionRepository, "idsOf" | "forgetIds">,
    @inject(OWNED_DATA_STORES_TOKEN) private readonly stores: readonly OwnedDataStore[],
    @inject(LINKED_CHARACTERS_USECASE_TOKEN)
    private readonly linked: Pick<LinkedCharactersUseCase, "of"> | null = null,
  ) {}

  /** For a login that finds a new owner. Rejects when a step fails; it can run again. */
  async deleteAllOf(characterId: CharacterId, hooks: SessionEndHooks = {}): Promise<void> {
    await this.deleteOf(characterId, null, hooks);
  }

  /**
   * For every character logged in in this browser. False without an active session. Rejects when a
   * step fails. The other sessions end first, so
   * that they cannot save again; the caller's own ends last, so that it can ask again.
   */
  async execute(
    secret: string | null,
    onEnd?: (id: SessionId) => void,
    afterRemoved?: (id: SessionId) => Promise<void>,
  ): Promise<boolean> {
    const session = await this.sessions.current(secret);
    if (session === null) return false;
    const { id: own, characterId } = session;
    for (const added of (await this.linked?.of(session)) ?? []) {
      // Without a login here, the character may have another owner by now.
      if (added.session !== null)
        await this.deleteOf(added.characterId, null, { onEnd, afterRemoved });
    }
    await this.deleteOf(characterId, own, { onEnd, afterRemoved });
    await this.sessions.logOutById(own, onEnd, afterRemoved);
    return true;
  }

  private async deleteOf(
    characterId: CharacterId,
    keep: SessionId | null,
    { onEnd, afterRemoved }: SessionEndHooks,
  ): Promise<void> {
    const ids = await this.stored.idsOf(characterId);
    await Promise.all(
      ids
        .filter((id) => id !== keep)
        .map((id) => this.sessions.logOutById(id, onEnd, afterRemoved)),
    );
    const ownerId = ownerIdForCharacter(characterId);
    for (const store of this.stores) await store.delete(ownerId);
    await this.stored.forgetIds(characterId);
  }
}

export const DELETE_SAVED_DATA_USECASE_TOKEN = createToken<DeleteSavedDataUseCase>(
  "identity.DeleteSavedDataUseCase",
);
