import { describe, expect, expectTypeOf, it } from "vitest";
import { ENTITY_NAME_SOURCE_TOKEN, type EntityNameSource } from "./entity-name-source.port";

describe("EntityNameSource", () => {
  it("names several ids at once and exposes a DI token", () => {
    expectTypeOf<EntityNameSource["resolveNames"]>().toEqualTypeOf<
      (ids: readonly number[], signal?: AbortSignal) => Promise<ReadonlyMap<number, string>>
    >();
    expect(typeof ENTITY_NAME_SOURCE_TOKEN).toBe("symbol");
  });
});
