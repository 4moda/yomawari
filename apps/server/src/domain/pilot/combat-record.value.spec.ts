import { describe, expect, it } from "vitest";
import { createCombatRecord } from "./combat-record.value";

describe("createCombatRecord", () => {
  it("creates a frozen CombatRecord with valid counts", () => {
    const record = createCombatRecord({ kills: 120, losses: 10, recentKillCount72h: 3 });

    expect(record).toEqual({ kills: 120, losses: 10, recentKillCount72h: 3 });
    expect(Object.isFrozen(record)).toBe(true);
  });

  it("allows zero counts", () => {
    expect(createCombatRecord({ kills: 0, losses: 0, recentKillCount72h: 0 })).toEqual({
      kills: 0,
      losses: 0,
      recentKillCount72h: 0,
    });
  });

  it("rejects negative, fractional, and non-finite counts", () => {
    expect(() => createCombatRecord({ kills: -1, losses: 0, recentKillCount72h: 0 })).toThrow(
      RangeError,
    );
    expect(() => createCombatRecord({ kills: 0, losses: 1.5, recentKillCount72h: 0 })).toThrow(
      RangeError,
    );
    expect(() =>
      createCombatRecord({ kills: 0, losses: 0, recentKillCount72h: Number.NaN }),
    ).toThrow(RangeError);
  });
});
