import type { DatabaseSync } from "node:sqlite";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { ANSIBLEX_SOURCE_TOKEN } from "../application/cartography/ansiblex-source.port";
import type { JumpBridgeSetRepository } from "../application/cartography/jump-bridge-set-repository.port";
import { JumpBridgesUseCase } from "../application/cartography/jump-bridges.usecase";
import { JUMP_GRAPH_TOKEN } from "../application/cartography/star-map.port";
import { SyncAnsiblexUseCase } from "../application/cartography/sync-ansiblex.usecase";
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
) {
  const graph = container.resolve(JUMP_GRAPH_TOKEN);
  const source = container.resolve(ANSIBLEX_SOURCE_TOKEN);
  const repository = new SqliteJumpBridgeSetRepository(db);
  const read = new JumpBridgeController(new JumpBridgesUseCase(repository, graph));

  return {
    async evidence(characterId: LocalAccountSelection["characterId"]) {
      const set = await repository.get(ownerIdForCharacter(characterId));
      if (set?.lastVerifiedSyncAtMs === undefined) return undefined;
      return {
        lastVerifiedSyncAtMs: set.lastVerifiedSyncAtMs,
        bridges: set.bridges.map(({ from, to }) => ({ from, to })),
      };
    },
    get: (characterId: LocalAccountSelection["characterId"]) => read.get(characterId),
    sync(before: LocalAccountSelection, token: EsiAccessToken) {
      const owner = ownerIdForCharacter(before.characterId);
      const scoped: JumpBridgeSetRepository = {
        get: (id) => (id === owner ? repository.get(id) : Promise.resolve(null)),
        put(set) {
          if (
            set.ownerId !== owner ||
            !sessions.writeWhileSelected(before, () => {
              repository.putSynchronously(set);
              return undefined;
            })
          )
            throw new Error("Ansiblex fixture selection changed.");
          return Promise.resolve();
        },
        delete: () => Promise.reject(new Error("Ansiblex fixture delete is disabled.")),
      };
      const bridges = new JumpBridgesUseCase(scoped, graph);
      const controller = new JumpBridgeController(
        bridges,
        new SyncAnsiblexUseCase(source, bridges, graph),
      );
      return controller.sync(before.characterId, { token, clearSession: false }, () =>
        sessions.isSelectionCurrent(before),
      );
    },
  };
}
