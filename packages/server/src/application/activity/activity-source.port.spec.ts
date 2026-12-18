import { describe, expect, expectTypeOf, it } from "vitest";
import type { SystemActivity } from "@yomawari/shared/domain/activity/system-activity.value";
import { ACTIVITY_SOURCE_TOKEN, type ActivitySource } from "./activity-source.port";

describe("ActivitySource", () => {
  it("fetches 1-hour system activity asynchronously and exposes a DI token", () => {
    expectTypeOf<ActivitySource["fetchSystemActivity"]>().toEqualTypeOf<
      () => Promise<readonly SystemActivity[]>
    >();
    expect(typeof ACTIVITY_SOURCE_TOKEN).toBe("symbol");
  });
});
