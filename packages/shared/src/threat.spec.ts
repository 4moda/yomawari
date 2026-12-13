import { describe, expect, expectTypeOf, it } from "vitest";
import {
  THREAT_GANGS_PATH,
  type GangCapability,
  type GangDto,
  type GangSightingDto,
  type GangSightingSource,
  type GangsResponse,
} from "./threat";

describe("threat shared constants", () => {
  it("exports the active gangs API path", () => {
    expect(THREAT_GANGS_PATH).toBe("/api/threats/gangs");
  });
});

describe("threat DTO types", () => {
  it("matches the documented GET active gangs response shape", () => {
    expectTypeOf<GangCapability>().toEqualTypeOf<
      "interdictor" | "heavyInterdictor" | "blackOps" | "cyno" | "capital"
    >();
    expectTypeOf<GangSightingSource>().toEqualTypeOf<"killmail" | "intel" | "local">();
    expectTypeOf<GangSightingDto>().toEqualTypeOf<{
      readonly systemId: number;
      readonly systemName: string | null;
      readonly observedAt: string;
      readonly source: GangSightingSource;
    }>();
    expectTypeOf<GangDto>().toEqualTypeOf<{
      readonly id: string;
      readonly memberCount: number;
      readonly memberIds: readonly number[];
      readonly lastSystemId: number;
      readonly lastSystemName: string | null;
      readonly lastSeenAt: string;
      readonly lastSource: GangSightingSource;
      readonly capabilities: readonly GangCapability[];
      readonly confidence: number;
      readonly sightings: readonly GangSightingDto[];
    }>();
    expectTypeOf<GangsResponse>().toEqualTypeOf<{
      readonly gangs: readonly GangDto[];
      readonly observedAt: string;
    }>();
  });
});
