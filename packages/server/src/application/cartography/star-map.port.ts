import { createToken } from "../../di/token";
import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import type { SdeVersion } from "@yomawari/shared/domain/cartography/sde-version.value";

/** DI tokens for the star map data loaded at startup. */
export const JUMP_GRAPH_TOKEN = createToken<JumpGraph>("cartography.JumpGraph");
export const SDE_VERSION_TOKEN = createToken<SdeVersion>("cartography.SdeVersion");
