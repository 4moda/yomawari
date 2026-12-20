import type { AccountId } from "@yomawari/shared/domain/identity/account.entity";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";

export interface AccountGrantKey {
  readonly accountId: AccountId;
  readonly characterId: CharacterId;
}

export interface AccountGrantMetadata {
  readonly revision: string;
  readonly scopes: readonly string[];
}

export interface AccountGrantCredential extends AccountGrantMetadata {
  /** Verified owner hash of this character's claim; internal to the grant refresh only. */
  readonly characterOwnerHash: string;
  /** The plaintext stays in server-only refresh code. */
  readonly refreshToken: string;
}

export interface AccountGrantRepository {
  metadata(key: AccountGrantKey): Promise<AccountGrantMetadata | null>;
  credential(key: AccountGrantKey): Promise<AccountGrantCredential | null>;
  /** Update only an existing grant with this exact revision; never create one.
   * A null refresh token means the provider did not rotate the existing credential.
   */
  rotate(
    key: AccountGrantKey,
    revision: string,
    scopes: readonly string[],
    refreshToken: string | null,
  ): Promise<string | null>;
}
