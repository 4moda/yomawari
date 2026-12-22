import type { PlayerLocationResponse } from "@yomawari/shared/location";
import { describe, expectTypeOf, it } from "vitest";
import type { LocationApi } from "./location-api.port";
import type { ApiResult } from "./api-result.port";

describe("LocationApi", () => {
  it("reads the player's location", () => {
    expectTypeOf<ReturnType<LocationApi["current"]>>().toEqualTypeOf<
      Promise<ApiResult<PlayerLocationResponse>>
    >();
  });
});
