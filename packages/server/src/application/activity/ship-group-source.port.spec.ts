import { describe, expect, expectTypeOf, it } from "vitest";
import { SHIP_GROUP_SOURCE_TOKEN, type ShipGroupSource } from "./ship-group-source.port";

describe("ShipGroupSource", () => {
  it("can be a plain map and exposes a DI token", () => {
    expectTypeOf<ReadonlyMap<number, number>>().toExtend<ShipGroupSource>();
    expect(typeof SHIP_GROUP_SOURCE_TOKEN).toBe("symbol");
  });
});
