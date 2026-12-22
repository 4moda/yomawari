import { describe, expectTypeOf, it } from "vitest";
import type { SovereigntyRelationsResponse } from "@yomawari/shared/diplomacy";
import type { DiplomacyApi } from "./diplomacy-api.port";
import type { ApiResult } from "./api-result.port";

describe("DiplomacyApi", () => {
  it("reads sovereignty standing relations", () => {
    expectTypeOf<ReturnType<DiplomacyApi["sovereignty"]>>().toEqualTypeOf<
      Promise<ApiResult<SovereigntyRelationsResponse>>
    >();
  });
});
