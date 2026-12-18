import { AUTO_ANSIBLEX_MEMBERS_MAX } from "@yomawari/shared/jump-bridges";
import type { AccountId } from "@yomawari/shared/domain/identity/account.entity";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ANSIBLEX_SCOPES } from "../application/cartography/ansiblex-source.port";
import type { AccountGrantTokenUseCase } from "../application/identity/account-grant-token.usecase";
import type { AccountSessionBinding } from "../application/identity/add-character-intent.port";
import type { SqliteAccountAuthRepository } from "../infrastructure/identity/account/sqlite-account-auth.repository";
import type { SqliteAccountRepository } from "../infrastructure/identity/account/sqlite-account.repository";
import type { createLocalAccountAnsiblex } from "./local-account-ansiblex.registry";

const MAX_RUNNING_ACCOUNTS = 2;
const MAX_RECENT_ATTEMPTS = 128;
const FRESH_MS = 6 * 60 * 60_000;
const COOLDOWN_MS = 30 * 60_000;

/** Clock is injectable for the isolated local fixture. No durable queue or scheduler. */
export function createLocalAnsiblexAutoSync(
  sessions: Pick<SqliteAccountAuthRepository, "accountOf" | "isGrantAuthorized">,
  accounts: Pick<SqliteAccountRepository, "get">,
  tokens: Pick<AccountGrantTokenUseCase, "refresh">,
  ansiblex: Pick<ReturnType<typeof createLocalAccountAnsiblex>, "evidence" | "syncAutomatically">,
  nowMs: () => number,
) {
  const running = new Set<AccountId>();
  const attempted = new Map<CharacterId, number>();

  async function run(sponsor: AccountSessionBinding) {
    const account = await accounts.get(sponsor.accountId);
    if (!account || account.characterIds.length > AUTO_ANSIBLEX_MEMBERS_MAX) return;
    for (const characterId of account.characterIds) {
      if ((await sessions.accountOf(sponsor.sessionId)) !== sponsor.accountId) return;
      try {
        if (!(await sessions.isGrantAuthorized(sponsor, characterId, ANSIBLEX_SCOPES))) continue;
        const saved = await ansiblex.evidence(characterId);
        if (saved && nowMs() - saved.lastVerifiedSyncAtMs < FRESH_MS) continue;
        const now = nowMs();
        for (const [attemptedCharacter, at] of attempted) {
          if (now - at >= COOLDOWN_MS) attempted.delete(attemptedCharacter);
        }
        if (attempted.has(characterId) || attempted.size >= MAX_RECENT_ATTEMPTS) continue;
        attempted.set(characterId, now);
        await ansiblex.syncAutomatically(
          sponsor,
          characterId,
          () => tokens.refresh(sponsor, characterId),
          nowMs,
        );
      } catch {
        // Old data survives errors, and a per-character failure never blocks the rest of the roster.
      }
    }
  }

  return (sponsor: AccountSessionBinding): void => {
    if (running.has(sponsor.accountId) || running.size >= MAX_RUNNING_ACCOUNTS) return;
    running.add(sponsor.accountId);
    void run(sponsor)
      .catch(() => undefined)
      .finally(() => {
        running.delete(sponsor.accountId);
      });
  };
}
