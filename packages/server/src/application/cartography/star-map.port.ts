import { createToken } from "../../di/token";
import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";

/** DI token for the star map loaded at startup. */
export const JUMP_GRAPH_TOKEN = createToken<JumpGraph>("cartography.JumpGraph");
