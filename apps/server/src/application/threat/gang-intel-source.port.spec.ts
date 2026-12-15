import { describe, expect, expectTypeOf, it } from "vitest";
import type { OwnerId } from "@yomawari/domain/shared-kernel/owner-id.value";
import { GANG_INTEL_SOURCE_TOKEN, type GangIntelSource } from "./gang-intel-source.port";

describe("GangIntelSource", () => {
  it("can only be asked for one owner's intel, and exposes a DI token", () => {
    expectTypeOf<Parameters<GangIntelSource["fetchIntel"]>>().toEqualTypeOf<[ownerId: OwnerId]>();
    expect(typeof GANG_INTEL_SOURCE_TOKEN).toBe("symbol");
  });
});
