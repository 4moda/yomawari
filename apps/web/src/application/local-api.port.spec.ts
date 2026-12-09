import { describe, expectTypeOf, it } from "vitest";
import type { LocalAnalyzeResponse } from "@yomawari/shared/local";
import type { LocalApi } from "./local-api.port";
import type { ApiResult } from "./map-api.port";

describe("LocalApi", () => {
  it("analyzes pasted local pilot names", () => {
    expectTypeOf<ReturnType<LocalApi["analyze"]>>().toEqualTypeOf<
      Promise<ApiResult<LocalAnalyzeResponse>>
    >();
  });
});
