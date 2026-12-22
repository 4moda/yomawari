import type { IntelReportsResponse } from "@yomawari/shared/intel";
import { describe, expectTypeOf, it } from "vitest";
import type { IntelApi } from "./intel-api.port";
import type { ApiResult } from "./api-result.port";

describe("IntelApi", () => {
  it("answers with the reports", () => {
    expectTypeOf<ReturnType<IntelApi["reports"]>>().toEqualTypeOf<
      Promise<ApiResult<IntelReportsResponse>>
    >();
  });
});
