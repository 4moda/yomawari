import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  createJumpBridgeSet,
  emptyJumpBridgeSet,
  type JumpBridgePair,
} from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import type { Connection } from "@yomawari/shared/domain/cartography/connection.value";
import {
  JUMP_BRIDGE_SET_REPOSITORY_TOKEN,
  type JumpBridgeSetRepository,
} from "./jump-bridge-set-repository.port";
import { JUMP_GRAPH_SOURCE_TOKEN, type JumpGraphSource } from "./star-map.port";

/** Reading and saving a character's registered Ansiblex jump bridges. */
@injectable()
export class JumpBridgesUseCase {
  constructor(
    @inject(JUMP_BRIDGE_SET_REPOSITORY_TOKEN)
    private readonly repository: JumpBridgeSetRepository,
    @inject(JUMP_GRAPH_SOURCE_TOKEN) private readonly graphs: JumpGraphSource,
  ) {}

  /** The character's saved jump bridges (empty when unsaved). Does not load the star map. */
  async getForCharacter(characterId: CharacterId): Promise<readonly Connection[]> {
    const ownerId = ownerIdForCharacter(characterId);
    const set = (await this.repository.get(ownerId)) ?? emptyJumpBridgeSet(ownerId);
    return set.bridges;
  }

  /** Validates, saves, and returns the character's jump bridges. */
  async saveForCharacter(
    characterId: CharacterId,
    pairs: readonly JumpBridgePair[],
    lastVerifiedSyncAtMs?: number,
  ): Promise<readonly Connection[]> {
    const ownerId = ownerIdForCharacter(characterId);
    const set = createJumpBridgeSet(ownerId, pairs, await this.graphs.load(), lastVerifiedSyncAtMs);
    await this.repository.put(set);
    return set.bridges;
  }
}

export const JUMP_BRIDGES_USECASE_TOKEN = createToken<JumpBridgesUseCase>(
  "cartography.JumpBridgesUseCase",
);
