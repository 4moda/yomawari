import { expectTypeOf, it } from "vitest";
import type { InjectionToken } from "../../di/token";
import { JUMP_GRAPH_SOURCE_TOKEN, type JumpGraphSource } from "./star-map.port";

it("types the token of the star map source", () => {
  expectTypeOf(JUMP_GRAPH_SOURCE_TOKEN).toEqualTypeOf<InjectionToken<JumpGraphSource>>();
});
