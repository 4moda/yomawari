import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ACTIVITY_SYSTEMS_PATH,
  type SystemActivityDto,
  type SystemActivityResponse,
} from "./activity";

describe("activity shared constants", () => {
  it("exports the system activity API path", () => {
    expect(ACTIVITY_SYSTEMS_PATH).toBe("/api/activity/systems");
  });
});

describe("activity DTO types", () => {
  it("matches the documented GET system activity response shape", () => {
    expectTypeOf<SystemActivityDto>().toEqualTypeOf<{
      readonly systemId: number;
      readonly shipJumps: number;
      readonly shipKills: number;
      readonly podKills: number;
      readonly npcKills: number;
      readonly recentKills: number;
    }>();
    expectTypeOf<SystemActivityResponse>().toEqualTypeOf<{
      readonly systems: readonly SystemActivityDto[];
      readonly observedAt: string;
    }>();
  });
});
