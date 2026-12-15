import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ACTIVITY_SYSTEM_ID_PARAM,
  ACTIVITY_SYSTEM_KILLS_PATH,
  ACTIVITY_SYSTEMS_PATH,
  SYSTEM_KILLS_MAX,
  type SystemActivityDto,
  type SystemActivityResponse,
  type SystemKillsResponse,
} from "./activity";

describe("activity shared constants", () => {
  it("exports the system activity API path", () => {
    expect(ACTIVITY_SYSTEMS_PATH).toBe("/api/v1/system-activities");
  });

  it("exports the system kills API path, its parameter and its limit", () => {
    expect(ACTIVITY_SYSTEM_KILLS_PATH).toBe("/api/activity/kills");
    expect(ACTIVITY_SYSTEM_ID_PARAM).toBe("systemId");
    expect(SYSTEM_KILLS_MAX).toBe(15);
  });
});

describe("activity DTO types", () => {
  it("lists a system's kills with the answer's time", () => {
    expectTypeOf<SystemKillsResponse>().toHaveProperty("systemId").toEqualTypeOf<number>();
    expectTypeOf<SystemKillsResponse>().toHaveProperty("observedAt").toEqualTypeOf<string>();
  });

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
      readonly recentKillsSince?: string | null;
    }>();
  });
});
