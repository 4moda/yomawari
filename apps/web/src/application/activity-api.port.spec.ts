import { describe, expectTypeOf, it } from "vitest";
import type { SystemActivityResponse } from "@yomawari/shared/activity";
import type { ActivityApi } from "./activity-api.port";
import type { ApiResult } from "./map-api.port";

describe("ActivityApi", () => {
  it("reads per-system activity statistics", () => {
    expectTypeOf<ReturnType<ActivityApi["systems"]>>().toEqualTypeOf<
      Promise<ApiResult<SystemActivityResponse>>
    >();
  });
});
