import type { IngestEventsResponse } from "@yomawari/shared/ingest";
import { describe, expectTypeOf, it } from "vitest";
import type { IngestApi } from "./ingest-api.port";
import type { ApiResult } from "./api-result.port";

describe("IngestApi", () => {
  it("answers a post with what became of the lines", () => {
    expectTypeOf<ReturnType<IngestApi["post"]>>().toEqualTypeOf<
      Promise<ApiResult<IngestEventsResponse>>
    >();
  });
});
