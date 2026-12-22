import type { GameCommandResponse } from "@yomawari/shared/game-client";
import { describe, expectTypeOf, it } from "vitest";
import type { GameClientApi } from "./game-client-api.port";
import type { ApiResult } from "./api-result.port";

describe("GameClientApi", () => {
  it("answers a command with its outcome", () => {
    expectTypeOf<ReturnType<GameClientApi["setWaypoint"]>>().toEqualTypeOf<
      Promise<ApiResult<GameCommandResponse>>
    >();
  });
});
