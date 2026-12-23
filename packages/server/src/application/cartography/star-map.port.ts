import { createToken } from "../../di/token";
import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";

/** Gives the star map. It is large, so the cloud reads it only when a use case first asks. */
export interface JumpGraphSource {
  load(): Promise<JumpGraph>;
}

export const JUMP_GRAPH_SOURCE_TOKEN = createToken<JumpGraphSource>("cartography.JumpGraphSource");
