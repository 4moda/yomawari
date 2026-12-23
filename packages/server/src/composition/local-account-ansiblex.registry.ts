import type { DatabaseSync } from "node:sqlite";
import { apiError } from "@yomawari/shared/api-error";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  ANSIBLEX_SCOPES,
  ANSIBLEX_SOURCE_TOKEN,
} from "../application/cartography/ansiblex-source.port";
import type { JumpBridgeSetRepository } from "../application/cartography/jump-bridge-set-repository.port";
import { JumpBridgesUseCase } from "../application/cartography/jump-bridges.usecase";
import { JUMP_GRAPH_SOURCE_TOKEN } from "../application/cartography/star-map.port";
import { SyncAnsiblexUseCase } from "../application/cartography/sync-ansiblex.usecase";
import type { AccountSessionBinding } from "../application/identity/add-character-intent.port";
import type { EsiAccessToken } from "../application/identity/esi-token.usecase";
import type { Container } from "../di/container";
import { SqliteJumpBridgeSetRepository } from "../infrastructure/cartography/jump-bridge/sqlite-jump-bridge-set.repository";
import type {
  LocalAccountSelection,
  SqliteAccountAuthRepository,
} from "../infrastructure/identity/account/sqlite-account-auth.repository";
import { JumpBridgeController } from "../presentation/cartography/jump-bridge.controller";

/** Only the protected local fixture composes this writer. Normal/cloud Ansiblex is unchanged. */
export function createLocalAccountAnsiblex(
  container: Container,
  db: DatabaseSync,
  sessions: SqliteAccountAuthRepository,
  serialize = false,
) {
  const graphs = container.resolve(JUMP_GRAPH_SOURCE_TOKEN);
  const source = container.resolve(ANSIBLEX_SOURCE_TOKEN);
  const repository = new SqliteJumpBridgeSetRepository(db);
  const read = new JumpBridgeController(new JumpBridgesUseCase(repository, graphs));

  const running = new Set<CharacterId>();

  async function withCharacter<T>(id: CharacterId, sync: () => Promise<T>): Promise<T | "busy"> {
    if (!serialize) return sync();
    if (running.has(id)) return "busy";
    running.add(id);
    try {
      return await sync();
    } finally {
      running.delete(id);
    }
  }

  function scopedSync(characterId: CharacterId, write: (put: () => undefined) => boolean) {
    const owner = ownerIdForCharacter(characterId);
    const scoped: JumpBridgeSetRepository = {
      get: (id) => (id === owner ? repository.get(id) : Promise.resolve(null)),
      put(set) {
        if (
          set.ownerId !== owner ||
          !write(() => {
            repository.putSynchronously(set);
            return undefined;
          })
        )
          throw new Error("Ansiblex fixture authorization changed.");
        return Promise.resolve();
      },
      delete: () => Promise.reject(new Error("Ansiblex fixture delete is disabled.")),
    };
    const bridges = new JumpBridgesUseCase(scoped, graphs);
    return new JumpBridgeController(bridges, new SyncAnsiblexUseCase(source, bridges, graphs));
  }

  return {
    async evidence(characterId: CharacterId) {
      const set = await repository.get(ownerIdForCharacter(characterId));
      if (set?.lastVerifiedSyncAtMs === undefined) return undefined;
      return {
        lastVerifiedSyncAtMs: set.lastVerifiedSyncAtMs,
        bridges: set.bridges.map(({ from, to }) => ({ from, to })),
      };
    },
    get: (characterId: CharacterId) => read.get(characterId),
    async sync(before: LocalAccountSelection, token: EsiAccessToken) {
      const result = await withCharacter(before.characterId, () => {
        const controller = scopedSync(before.characterId, (write) =>
          sessions.writeWhileSelected(before, write),
        );
        return controller.sync(before.characterId, { token, clearSession: false }, () =>
          sessions.isSelectionCurrent(before),
        );
      });
      return result === "busy" ? apiError("unavailable", "Ansiblex sync already running") : result;
    },
    async syncAutomatically(
      sponsor: AccountSessionBinding,
      characterId: CharacterId,
      refresh: () => Promise<EsiAccessToken | null>,
      nowMs: () => number,
    ) {
      await withCharacter(characterId, async () => {
        const token = await refresh();
        const authorized = () => sessions.isGrantAuthorized(sponsor, characterId, ANSIBLEX_SCOPES);
        if (token === null || !(await authorized())) return;
        const controller = scopedSync(characterId, (write) =>
          sessions.writeWhileGrantAuthorized(sponsor, characterId, ANSIBLEX_SCOPES, write),
        );
        await controller.sync(characterId, { token, clearSession: false }, authorized, nowMs);
      });
    },
  };
}
