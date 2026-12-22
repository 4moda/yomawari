import { describe, expectTypeOf, it } from "vitest";
import type { ApiResult } from "./api-result.port";

describe("ApiResult", () => {
  it("answers with the body or an API error code", () => {
    expectTypeOf<ApiResult<number>>().toEqualTypeOf<
      | { readonly kind: "ok"; readonly value: number }
      | {
          readonly kind: "error";
          readonly code:
            "badRequest" | "unauthorized" | "forbidden" | "notFound" | "internal" | "unavailable";
          readonly reason?: "scopeMissing";
          readonly retryAt?: string;
        }
    >();
  });
});
