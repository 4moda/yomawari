import { describe, expect, expectTypeOf, it } from "vitest";
import { SHIP_GROUP_SOURCE_TOKEN, type ShipGroupSource } from "./ship-group-source.port";

describe("ShipGroupSource", () => {
  it("looks up several ship types at once and exposes a DI token", () => {
    expectTypeOf<ShipGroupSource["resolveShipGroups"]>().toEqualTypeOf<
      (shipTypeIds: readonly number[], signal?: AbortSignal) => Promise<ReadonlyMap<number, number>>
    >();
    expect(typeof SHIP_GROUP_SOURCE_TOKEN).toBe("symbol");
  });
});
