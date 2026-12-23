import { describe, expect, expectTypeOf, it } from "vitest";
import {
  SOVEREIGNTY_FILE_PATH,
  SOVEREIGNTY_FORMAT_VERSION,
  type DiplomacyRelation,
  type SovereigntyRelationDto,
  type SovereigntyRelationsResponse,
} from "./diplomacy";

describe("diplomacy shared constants", () => {
  it("names the sovereignty file and its format", () => {
    expect(SOVEREIGNTY_FILE_PATH).toBe("/data/sovereignty.json");
    expect(SOVEREIGNTY_FORMAT_VERSION).toBe(1);
  });
});

describe("diplomacy DTO types", () => {
  it("gives each system its relation", () => {
    expectTypeOf<DiplomacyRelation>().toEqualTypeOf<"friendly" | "neutral" | "hostile">();
    expectTypeOf<SovereigntyRelationDto>().toEqualTypeOf<{
      readonly systemId: number;
      readonly relation: DiplomacyRelation;
    }>();
    expectTypeOf<SovereigntyRelationsResponse>().toEqualTypeOf<{
      readonly systems: readonly SovereigntyRelationDto[];
      readonly personalized: boolean;
    }>();
  });
});
