import { describe, expectTypeOf, it } from "vitest";
import type { ApiResult, MapApi } from "./map-api.port";

describe("MapApi", () => {
  it("answers with the body or an API error code", () => {
    expectTypeOf<ApiResult<number>>().toEqualTypeOf<
      | { readonly kind: "ok"; readonly value: number }
      | {
          readonly kind: "error";
          readonly code: "badRequest" | "notFound" | "internal" | "unavailable";
        }
    >();
    expectTypeOf<MapApi["neighborhood"]>().parameters.toEqualTypeOf<[number, number]>();
  });
});
