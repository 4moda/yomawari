import { describe, expect, it } from "vitest";
import { createSovereignty } from "./sovereignty.entity";

const input = { systemId: 30000142, allianceId: 11, corporationId: 22, factionId: 33 };

describe("createSovereignty", () => {
  it("returns a frozen copy", () => {
    const sovereignty = createSovereignty(input);

    expect(sovereignty).toEqual(input);
    expect(Object.isFrozen(sovereignty)).toBe(true);
  });

  it("accepts null owners", () => {
    const none = { systemId: 30000142, allianceId: null, corporationId: null, factionId: null };

    expect(createSovereignty(none)).toEqual(none);
  });

  it.each(["allianceId", "corporationId", "factionId"] as const)(
    "rejects an invalid %s",
    (field) => {
      for (const value of [0, -1, 1.5, Number.NaN]) {
        expect(() => createSovereignty({ ...input, [field]: value })).toThrow(RangeError);
      }
    },
  );

  it("rejects an invalid system id", () => {
    expect(() => createSovereignty({ ...input, systemId: 0 })).toThrow(RangeError);
  });
});
