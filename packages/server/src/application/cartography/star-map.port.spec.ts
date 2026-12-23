import { expectTypeOf, it } from "vitest";
import type { InjectionToken } from "../../di/token";
import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { JUMP_GRAPH_TOKEN } from "./star-map.port";

it("types the token of the star map", () => {
  expectTypeOf(JUMP_GRAPH_TOKEN).toEqualTypeOf<InjectionToken<JumpGraph>>();
});
