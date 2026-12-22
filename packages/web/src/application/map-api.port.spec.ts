import { describe, expectTypeOf, it } from "vitest";
import type { SystemSearchResponse } from "@yomawari/shared/map";
import type { ApiResult } from "./api-result.port";
import type { MapApi } from "./map-api.port";

describe("MapApi", () => {
  it("searches systems and answers with an ApiResult", () => {
    expectTypeOf<MapApi["searchSystems"]>().parameters.toEqualTypeOf<[string]>();
    expectTypeOf<ReturnType<MapApi["searchSystems"]>>().toEqualTypeOf<
      Promise<ApiResult<SystemSearchResponse>>
    >();
  });
});
