import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import type { Connection } from "@yomawari/shared/domain/cartography/connection.value";
import {
  createJumpBridgeSet,
  emptyJumpBridgeSet,
  type JumpBridgePair,
  type JumpBridgeSet,
} from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import {
  securityBandOf,
  type SecurityBand,
} from "@yomawari/shared/domain/cartography/security-band.value";
import type { SolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import {
  JUMP_BRIDGE_SET_REPOSITORY_TOKEN,
  type JumpBridgeSetRepository,
} from "./jump-bridge-set-repository.port";
import { JUMP_GRAPH_TOKEN } from "./star-map.port";

/** One endpoint of a registered Ansiblex jump bridge, enriched from the star map. */
export interface EnrichedJumpBridgeEnd {
  readonly id: SystemId;
  readonly name: string;
  readonly securityStatus: number;
  readonly securityBand: SecurityBand;
}

/** A registered Ansiblex jump bridge with both endpoints enriched from the star map. */
export interface EnrichedJumpBridge {
  readonly from: EnrichedJumpBridgeEnd;
  readonly to: EnrichedJumpBridgeEnd;
}

/** Reading and saving a character's registered Ansiblex jump bridges. */
@injectable()
export class JumpBridgesUseCase {
  constructor(
    @inject(JUMP_BRIDGE_SET_REPOSITORY_TOKEN)
    private readonly repository: JumpBridgeSetRepository,
    @inject(JUMP_GRAPH_TOKEN) private readonly graph: JumpGraph,
  ) {}

  /** Enriched jump bridges for the character (empty list when unsaved). */
  async getForCharacter(characterId: CharacterId): Promise<readonly EnrichedJumpBridge[]> {
    const ownerId = ownerIdForCharacter(characterId);
    const set = (await this.repository.get(ownerId)) ?? emptyJumpBridgeSet(ownerId);
    return this.enrich(set);
  }

  /** Raw jump bridge connections for the character (empty list when unsaved), for graph overlay. */
  async getConnectionsForCharacter(characterId: CharacterId): Promise<readonly Connection[]> {
    const ownerId = ownerIdForCharacter(characterId);
    const set = await this.repository.get(ownerId);
    return set?.bridges ?? [];
  }

  /** Validates, saves, and returns the character's enriched jump bridges. */
  async saveForCharacter(
    characterId: CharacterId,
    pairs: readonly JumpBridgePair[],
    lastVerifiedSyncAtMs?: number,
  ): Promise<readonly EnrichedJumpBridge[]> {
    const ownerId = ownerIdForCharacter(characterId);
    const set = createJumpBridgeSet(ownerId, pairs, this.graph, lastVerifiedSyncAtMs);
    await this.repository.put(set);
    return this.enrich(set);
  }

  private enrich(set: JumpBridgeSet): readonly EnrichedJumpBridge[] {
    return set.bridges.map(({ from, to }) => ({
      from: toEnd(this.graph.system(from)),
      to: toEnd(this.graph.system(to)),
    }));
  }
}

function toEnd(system: SolarSystem): EnrichedJumpBridgeEnd {
  return {
    id: system.id,
    name: system.name,
    securityStatus: system.securityStatus,
    securityBand: securityBandOf(system),
  };
}

export const JUMP_BRIDGES_USECASE_TOKEN = createToken<JumpBridgesUseCase>(
  "cartography.JumpBridgesUseCase",
);
