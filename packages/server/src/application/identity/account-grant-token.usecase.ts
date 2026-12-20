import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { AccountGrantKey, AccountGrantRepository } from "./account-grant-repository.port";
import type { AccountSessionBinding, AccountSessionReader } from "./add-character-intent.port";
import { SsoInvalidGrantError, type EveSso } from "./eve-sso.port";
import type { EsiAccessToken } from "./esi-token.usecase";

const FAILED = "Unable to refresh the account character grant.";

const MAX_CACHED_GRANTS = 64;
const ACCESS_TOKEN_MARGIN_MS = 60_000;

/** Call only with the authorized effective character, never an implicit target. */
export class AccountGrantTokenUseCase {
  private readonly pending = new Map<string, Promise<void>>();
  private readonly cache = new Map<
    string,
    {
      readonly revision: string;
      readonly expiresAtMs: number;
      readonly token: EsiAccessToken;
    }
  >();

  constructor(
    private readonly sessions: AccountSessionReader,
    private readonly grants: AccountGrantRepository,
    private readonly sso: Pick<EveSso, "refresh">,
    private readonly nowMs: () => number = Date.now,
    private readonly cacheAccessTokens = false,
  ) {}

  async refresh(
    binding: AccountSessionBinding,
    characterId: CharacterId,
  ): Promise<EsiAccessToken | null> {
    const key = { accountId: binding.accountId, characterId };
    const lockKey = JSON.stringify([binding.accountId, characterId]);
    const refresh = (this.pending.get(lockKey) ?? Promise.resolve()).then(() =>
      this.refreshOwned(binding, key, lockKey),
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
    lockKey: string,
  ): Promise<EsiAccessToken | null> {
    if (!(await this.isLive(binding))) return null;
    const cached = this.cache.get(lockKey);
    if (cached) {
      this.cache.delete(lockKey);
      if (
        cached.expiresAtMs > this.nowMs() + ACCESS_TOKEN_MARGIN_MS &&
        (await this.grants.metadata(key))?.revision === cached.revision &&
        (await this.isLive(binding))
      ) {
        this.cache.set(lockKey, cached);
        return cached.token;
      }
    }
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

    const token = {
      characterId: key.characterId,
      accessToken: refreshed.accessToken,
      scopes: Object.freeze([...refreshed.scopes]),
    };
    if (this.cacheAccessTokens) {
      this.cache.set(lockKey, { revision, expiresAtMs: refreshed.expiresAt.getTime(), token });
      if (this.cache.size > MAX_CACHED_GRANTS) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
    }
    return token;
  }

  private async isLive(binding: AccountSessionBinding): Promise<boolean> {
    return (await this.sessions.accountOf(binding.sessionId)) === binding.accountId;
  }
}
