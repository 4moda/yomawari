import { describe, expectTypeOf, it } from "vitest";
import type { ApiResult, MapApi } from "./map-api.port";

describe("MapApi", () => {
  it("answers with the body or an API error code", () => {
    expectTypeOf<ApiResult<number>>().toEqualTypeOf<
      | { readonly kind: "ok"; readonly value: number }
      | {
          readonly kind: "error";
          readonly code:
            "badRequest" | "unauthorized" | "forbidden" | "notFound" | "internal" | "unavailable";
          readonly reason?: "scopeMissing";
          readonly retryAt?: string;
        }
    >();
    expectTypeOf<MapApi["searchSystems"]>().parameters.toEqualTypeOf<[string]>();
  });
});
