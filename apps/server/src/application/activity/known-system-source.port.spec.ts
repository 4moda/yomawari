import { describe, expect, expectTypeOf, it } from "vitest";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { KNOWN_SYSTEM_SOURCE_TOKEN, type KnownSystemSource } from "./known-system-source.port";

describe("KnownSystemSource", () => {
  it("tells whether a system exists, and exposes a DI token", () => {
    expectTypeOf<KnownSystemSource["has"]>().toEqualTypeOf<(systemId: SystemId) => boolean>();
    expect(typeof KNOWN_SYSTEM_SOURCE_TOKEN).toBe("symbol");
  });
});
