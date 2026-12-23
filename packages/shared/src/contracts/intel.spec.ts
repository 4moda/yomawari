import { describe, expectTypeOf, it } from "vitest";
import type { IntelReportsResponse, IntelStatusDto } from "./intel";

describe("intel DTO types", () => {
  it("tells sightings from a clear system", () => {
    expectTypeOf<IntelStatusDto>().toEqualTypeOf<"sighting" | "notVisible" | "clear">();
    expectTypeOf<
      IntelReportsResponse["reports"][number]["status"]
    >().toEqualTypeOf<IntelStatusDto>();
  });
});
