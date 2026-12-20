import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { AccountGrantKey, AccountGrantRepository } from "./account-grant-repository.port";
import type { AccountSessionBinding, AccountSessionReader } from "./add-character-intent.port";
import { SsoInvalidGrantError, type EveSso } from "./eve-sso.port";
import type { EsiAccessToken } from "./esi-token.usecase";

const FAILED = "Unable to refresh the account character grant.";

/** No cache or runtime routing here. Call only with the authorized effective character. */
export class AccountGrantTokenUseCase {
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly sessions: AccountSessionReader,
    private readonly grants: AccountGrantRepository,
    private readonly sso: Pick<EveSso, "refresh">,
    private readonly nowMs: () => number = Date.now,
  ) {}

  async refresh(
    binding: AccountSessionBinding,
    characterId: CharacterId,
  ): Promise<EsiAccessToken | null> {
    const key = { accountId: binding.accountId, characterId };
    const lockKey = JSON.stringify([binding.accountId, characterId]);
    const refresh = (this.pending.get(lockKey) ?? Promise.resolve()).then(() =>
      this.refreshOwned(binding, key),
    );
    const done = refresh.then(
      () => undefined,
      () => undefined,
    );
    this.pending.set(lockKey, done);
    try {
      return await refresh;
    } catch {
      throw new Error(FAILED);
    } finally {
      if (this.pending.get(lockKey) === done) this.pending.delete(lockKey);
    }
  }

  private async refreshOwned(
    binding: AccountSessionBinding,
    key: AccountGrantKey,
  ): Promise<EsiAccessToken | null> {
    if (!(await this.isLive(binding))) return null;
    const current = await this.grants.credential(key);
    if (!current || !(await this.isLive(binding))) return null;

    let refreshed: Awaited<ReturnType<EveSso["refresh"]>>;
    try {
      refreshed = await this.sso.refresh(current.refreshToken);
    } catch (error) {
      if (error instanceof SsoInvalidGrantError) return null; // Never delete the provider credential on rejection.
      throw error;
    }
    if (
      refreshed.characterId !== key.characterId ||
      refreshed.characterOwnerHash !== current.characterOwnerHash ||
      !refreshed.accessToken ||
      !(refreshed.expiresAt.getTime() > this.nowMs()) ||
      refreshed.scopes.some((scope) => !current.scopes.includes(scope))
    )
      return null;

    // Even if the requesting browser ended during CCP's exchange, persist a valid rotation for
    // the remaining sessions, but only at the original grant revision and with the same owner.
    // A revoked grant or a competing newer token is never overwritten or resurrected.
    const revision = await this.grants.rotate(
      key,
      current.revision,
      refreshed.scopes,
      refreshed.refreshToken,
    );
    if (revision === null) return null;
    if (
      (await this.grants.metadata(key))?.revision !== revision ||
      !(await this.isLive(binding)) ||
      !(refreshed.expiresAt.getTime() > this.nowMs())
    )
      return null;

    return {
      characterId: key.characterId,
      accessToken: refreshed.accessToken,
      scopes: Object.freeze([...refreshed.scopes]),
    };
  }

  private async isLive(binding: AccountSessionBinding): Promise<boolean> {
    return (await this.sessions.accountOf(binding.sessionId)) === binding.accountId;
  }
}
