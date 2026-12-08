import { describe, expect, expectTypeOf, it } from "vitest";
import {
  DIPLOMACY_SOVEREIGNTY_PATH,
  type DiplomacyRelation,
  type SovereigntyRelationDto,
  type SovereigntyRelationsResponse,
} from "./diplomacy";

describe("diplomacy shared constants", () => {
  it("exports the sovereignty API path", () => {
    expect(DIPLOMACY_SOVEREIGNTY_PATH).toBe("/api/diplomacy/sovereignty");
  });
});

describe("diplomacy DTO types", () => {
  it("matches the documented GET sovereignty response shape", () => {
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
