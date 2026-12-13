import { describe, expectTypeOf, it } from "vitest";
import type { Affiliation, IntelDirectory } from "./intel-directory.port";

describe("IntelDirectory", () => {
  it("looks up affiliations, names and ship groups by id", () => {
    expectTypeOf<IntelDirectory["affiliationsOf"]>().toEqualTypeOf<
      (characterIds: readonly number[]) => Promise<ReadonlyMap<number, Affiliation>>
    >();
    expectTypeOf<IntelDirectory["resolveNames"]>().toEqualTypeOf<
      (ids: readonly number[]) => Promise<ReadonlyMap<number, string>>
    >();
    expectTypeOf<IntelDirectory["resolveShipGroups"]>().toEqualTypeOf<
      (shipTypeIds: readonly number[]) => Promise<ReadonlyMap<number, number>>
    >();
  });
});
