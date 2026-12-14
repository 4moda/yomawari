import { describe, expect, expectTypeOf, it } from "vitest";
import { ALLIANCE_SOURCE_TOKEN, type AllianceSource } from "./alliance-source.port";

describe("AllianceSource", () => {
  it("fetches an alliance's name and ticker and exposes a DI token", () => {
    expectTypeOf<Awaited<ReturnType<AllianceSource["fetchAlliance"]>>>().toEqualTypeOf<{
      readonly name: string;
      readonly ticker: string;
    }>();
    expect(typeof ALLIANCE_SOURCE_TOKEN).toBe("symbol");
  });
});
