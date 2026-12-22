import { describe, expectTypeOf, it } from "vitest";
import type { AuthMeResponse } from "@yomawari/shared/auth";
import type { AuthApi } from "./auth-api.port";
import type { ApiResult } from "./api-result.port";

describe("AuthApi", () => {
  it("answers both calls with the me body", () => {
    expectTypeOf<ReturnType<AuthApi["me"]>>().toEqualTypeOf<Promise<ApiResult<AuthMeResponse>>>();
    expectTypeOf<AuthApi["logout"]>().parameters.toEqualTypeOf<[]>();
  });
});
