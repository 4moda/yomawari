import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import type { JumpBridgePair } from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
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
    const systems = new Map(this.graph.systems().map(({ id, name }) => [name.toLowerCase(), id]));
    const pairs = new Map<string, JumpBridgePair>();
    for (const { name, systemId } of structures) {
      const halves = name.split(" » ");
      const origin = this.graph.system(toSystemId(systemId));
      const destination = halves[1]?.split(" - ", 1)[0]?.trim().toLowerCase();
      const to = destination === undefined ? undefined : systems.get(destination);
      if (
        halves.length !== 2 ||
        halves[0]?.trim().toLowerCase() !== origin.name.toLowerCase() ||
        to === undefined ||
        to === origin.id
      ) {
        throw new Error("Unverified Ansiblex system pair");
      }
      const [from, end] = origin.id < to ? [origin.id, to] : [to, origin.id];
      pairs.set(`${String(from)}:${String(end)}`, { from, to: end });
    }
    if (!(await stillAuthenticated())) return "sessionEnded";
    // Save this verified search, including a clean zero. Failures throw before any write.
    return this.bridges.saveForCharacter(characterId, [...pairs.values()], nowMs());
  }
}

export const SYNC_ANSIBLEX_USECASE_TOKEN = createToken<SyncAnsiblexUseCase>(
  "cartography.SyncAnsiblexUseCase",
);
