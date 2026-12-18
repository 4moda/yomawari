import { describe, expect, expectTypeOf, it } from "vitest";
import type { InjectionToken } from "../../di/token";
import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import type { SdeVersion } from "@yomawari/shared/domain/cartography/sde-version.value";
import { JUMP_GRAPH_TOKEN, SDE_VERSION_TOKEN } from "./star-map.port";

describe("star-map tokens", () => {
  it("exposes distinct typed tokens for JumpGraph and SdeVersion", () => {
    expect(JUMP_GRAPH_TOKEN).not.toBe(SDE_VERSION_TOKEN);
    expectTypeOf(JUMP_GRAPH_TOKEN).toEqualTypeOf<InjectionToken<JumpGraph>>();
    expectTypeOf(SDE_VERSION_TOKEN).toEqualTypeOf<InjectionToken<SdeVersion>>();
  });
});
