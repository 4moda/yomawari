import { describe, expect, expectTypeOf, it } from "vitest";
import {
  JUMP_BRIDGES_MAX,
  JUMP_BRIDGES_PATH,
  jumpBridgesPath,
  type JumpBridgeDto,
  type JumpBridgeEndDto,
  type JumpBridgePairInput,
  type JumpBridgesResponse,
  type PutJumpBridgesRequest,
} from "./jump-bridges";
import type { SecurityBand } from "./map";

describe("jump-bridges shared constants", () => {
  it("exports the API path and bridge cap", () => {
    expect(JUMP_BRIDGES_PATH).toBe("/api/v1/characters/:characterId/jump-bridges");
    expect(jumpBridgesPath(42)).toBe("/api/v1/characters/42/jump-bridges");
    expect(JUMP_BRIDGES_MAX).toBe(200);
  });
});

describe("jump-bridges DTO types", () => {
  it("matches the documented GET response and PUT request shapes", () => {
    expectTypeOf<JumpBridgeEndDto>().toEqualTypeOf<{
      readonly id: number;
      readonly name: string;
      readonly securityStatus: number;
      readonly securityBand: SecurityBand;
    }>();
    expectTypeOf<JumpBridgeDto>().toEqualTypeOf<{
      readonly from: JumpBridgeEndDto;
      readonly to: JumpBridgeEndDto;
    }>();
    expectTypeOf<JumpBridgesResponse>().toEqualTypeOf<{
      readonly bridges: readonly JumpBridgeDto[];
    }>();
    expectTypeOf<JumpBridgePairInput>().toEqualTypeOf<{
      readonly from: number;
      readonly to: number;
    }>();
    expectTypeOf<PutJumpBridgesRequest>().toEqualTypeOf<{
      readonly bridges: readonly JumpBridgePairInput[];
    }>();
  });
});
