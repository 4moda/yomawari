import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { resolveAnsiblexPairs } from "@yomawari/shared/domain/cartography/ansiblex-candidate.service";
import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { createToken } from "../../di/token";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { ANSIBLEX_SOURCE_TOKEN, type AnsiblexSource } from "./ansiblex-source.port";
import {
  JUMP_BRIDGES_USECASE_TOKEN,
  type EnrichedJumpBridge,
  type JumpBridgesUseCase,
} from "./jump-bridges.usecase";
import { JUMP_GRAPH_TOKEN } from "./star-map.port";

@injectable()
export class SyncAnsiblexUseCase {
  constructor(
    @inject(ANSIBLEX_SOURCE_TOKEN) private readonly source: AnsiblexSource,
    @inject(JUMP_BRIDGES_USECASE_TOKEN) private readonly bridges: JumpBridgesUseCase,
    @inject(JUMP_GRAPH_TOKEN) private readonly graph: JumpGraph,
  ) {}

  async sync(
    characterId: CharacterId,
    accessToken: string,
    stillAuthenticated: () => Promise<boolean>,
    nowMs: () => number = Date.now,
  ): Promise<readonly EnrichedJumpBridge[] | "sessionEnded"> {
    const structures = await this.source.find(characterId, accessToken);
    const pairs = resolveAnsiblexPairs(structures, this.graph);
    if (!(await stillAuthenticated())) return "sessionEnded";
    // Save this verified search, including a clean zero. Failures throw before any write.
    return this.bridges.saveForCharacter(characterId, pairs, nowMs());
  }
}

export const SYNC_ANSIBLEX_USECASE_TOKEN = createToken<SyncAnsiblexUseCase>(
  "cartography.SyncAnsiblexUseCase",
);
