import { describe, expectTypeOf, it } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { ApiResult } from "./api-result.port";
import type { SettingsApi } from "./settings-api.port";

describe("SettingsApi", () => {
  it("reads and replaces the user's settings", () => {
    expectTypeOf<ReturnType<SettingsApi["get"]>>().toEqualTypeOf<Promise<ApiResult<SettingsDto>>>();
    expectTypeOf<SettingsApi["update"]>().parameters.toEqualTypeOf<
      [characterId: number, settings: SettingsDto]
    >();
    expectTypeOf<ReturnType<SettingsApi["update"]>>().toEqualTypeOf<
      Promise<ApiResult<SettingsDto>>
    >();
  });
});
