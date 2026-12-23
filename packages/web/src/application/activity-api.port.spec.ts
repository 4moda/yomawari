import { describe, expectTypeOf, it } from "vitest";
import type { ActivityFile, SystemKillsResponse } from "@yomawari/shared/activity";
import type { ActivityApi } from "./activity-api.port";
import type { ApiResult } from "./api-result.port";

describe("ActivityApi", () => {
  it("reads per-system activity statistics", () => {
    expectTypeOf<ReturnType<ActivityApi["systems"]>>().toEqualTypeOf<
      Promise<ApiResult<ActivityFile>>
    >();
  });

  it("reads one system's killmails", () => {
    expectTypeOf<ReturnType<ActivityApi["systemKills"]>>().toEqualTypeOf<
      Promise<ApiResult<SystemKillsResponse>>
    >();
  });
});
