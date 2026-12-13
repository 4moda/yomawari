import { describe, expect, expectTypeOf, it } from "vitest";
import { GANG_SHIP_SOURCE_TOKEN, type GangShipSource } from "./gang-ship-source.port";

describe("GangShipSource", () => {
  it("looks up ship groups and their roles, and exposes a DI token", () => {
    expectTypeOf<GangShipSource["resolveShipGroups"]>().toEqualTypeOf<
      (shipTypeIds: readonly number[]) => Promise<ReadonlyMap<number, number>>
    >();
    expectTypeOf<GangShipSource["roleOfShipGroup"]>().toEqualTypeOf<(groupId: number) => string>();
    expect(typeof GANG_SHIP_SOURCE_TOKEN).toBe("symbol");
  });
});
