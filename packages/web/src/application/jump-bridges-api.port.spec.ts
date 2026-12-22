import { describe, expectTypeOf, it } from "vitest";
import type { JumpBridgesResponse } from "@yomawari/shared/jump-bridges";
import type { JumpBridgesApi } from "./jump-bridges-api.port";
import type { ApiResult } from "./api-result.port";

describe("JumpBridgesApi", () => {
  it("reads the user's jump bridges", () => {
    expectTypeOf<ReturnType<JumpBridgesApi["get"]>>().toEqualTypeOf<
      Promise<ApiResult<JumpBridgesResponse>>
    >();
  });
});
