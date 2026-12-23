import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ACTIVITY_FILE_PATH,
  ACTIVITY_FORMAT_VERSION,
  SYSTEM_KILLS_MAX,
  type ActivityFile,
  type SystemActivityDto,
  type SystemKillsResponse,
} from "./activity";

describe("activity shared constants", () => {
  it("names the activity file and its format", () => {
    expect(ACTIVITY_FILE_PATH).toBe("/data/activity.json");
    expect(ACTIVITY_FORMAT_VERSION).toBe(1);
  });

  it("limits the kills listed for one system", () => {
    expect(SYSTEM_KILLS_MAX).toBe(15);
  });
});

describe("activity DTO types", () => {
  it("lists a system's kills with the answer's time", () => {
    expectTypeOf<SystemKillsResponse>().toHaveProperty("systemId").toEqualTypeOf<number>();
    expectTypeOf<SystemKillsResponse>().toHaveProperty("observedAt").toEqualTypeOf<string>();
  });

  it("holds counts only, so an equal answer from ESI gives an equal file", () => {
    expectTypeOf<SystemActivityDto>().toEqualTypeOf<{
      readonly systemId: number;
      readonly shipJumps: number;
      readonly shipKills: number;
      readonly podKills: number;
      readonly npcKills: number;
    }>();
    expectTypeOf<ActivityFile>().toEqualTypeOf<{
      readonly formatVersion: 1;
      readonly systemActivities: readonly SystemActivityDto[];
    }>();
  });
});
