import { describe, expectTypeOf, it } from "vitest";
import type { GangsResponse } from "@yomawari/shared/threat";
import type { ApiResult } from "./map-api.port";
import type { ThreatApi } from "./threat-api.port";

describe("ThreatApi", () => {
  it("reads active gangs", () => {
    expectTypeOf<ReturnType<ThreatApi["gangs"]>>().toEqualTypeOf<
      Promise<ApiResult<GangsResponse>>
    >();
  });
});
