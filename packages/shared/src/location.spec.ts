import { describe, expect, expectTypeOf, it } from "vitest";
import { LOCATION_PATH, locationPath, type PlayerLocationResponse } from "./location";

describe("location shared contract", () => {
  it("exports the location API path", () => {
    expect(LOCATION_PATH).toBe("/api/v1/characters/:characterId/location");
    expect(locationPath(42)).toBe("/api/v1/characters/42/location");
  });

  it("matches the documented GET location response shape", () => {
    expectTypeOf<PlayerLocationResponse>().toEqualTypeOf<
      | { readonly status: "located"; readonly systemId: number }
      | { readonly status: "scopeMissing" }
    >();
  });
});
