import { describe, expect, expectTypeOf, it } from "vitest";
import type { Sovereignty } from "@yomawari/shared/domain/diplomacy/sovereignty.entity";
import { SOVEREIGNTY_SOURCE_TOKEN, type SovereigntySource } from "./sovereignty-source.port";

describe("SovereigntySource", () => {
  it("fetches the sovereignty map asynchronously and exposes a DI token", () => {
    expectTypeOf<SovereigntySource["fetchSovereigntyMap"]>().toEqualTypeOf<
      () => Promise<readonly Sovereignty[]>
    >();
    expect(typeof SOVEREIGNTY_SOURCE_TOKEN).toBe("symbol");
  });
});
