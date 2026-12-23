import { describe, expect, it } from "vitest";
import { toSystemId } from "../shared-kernel/system-id.value";
import { createSystemActivity } from "./system-activity.value";

describe("createSystemActivity", () => {
  it("creates a frozen SystemActivity with a branded systemId", () => {
    const activity = createSystemActivity({
      systemId: 30000142,
      shipJumps: 1200,
      shipKills: 4,
      podKills: 2,
      npcKills: 85,
    });

    expect(activity).toEqual({
      systemId: toSystemId(30000142),
      shipJumps: 1200,
      shipKills: 4,
      podKills: 2,
      npcKills: 85,
    });
    expect(Object.isFrozen(activity)).toBe(true);
  });

  it("allows zero counts", () => {
    const activity = createSystemActivity({
      systemId: 30000142,
      shipJumps: 0,
      shipKills: 0,
      podKills: 0,
      npcKills: 0,
    });

    expect(activity.shipJumps).toBe(0);
    expect(activity.npcKills).toBe(0);
  });

  it("rejects negative, fractional, or non-finite counts and a bad systemId", () => {
    const base = {
      systemId: 30000142,
      shipJumps: 1,
      shipKills: 2,
      podKills: 3,
      npcKills: 4,
    };

    expect(() => createSystemActivity({ ...base, systemId: 0 })).toThrow(RangeError);
    expect(() => createSystemActivity({ ...base, shipJumps: -1 })).toThrow(RangeError);
    expect(() => createSystemActivity({ ...base, shipKills: 1.5 })).toThrow(RangeError);
    expect(() => createSystemActivity({ ...base, podKills: Number.NaN })).toThrow(RangeError);
    expect(() => createSystemActivity({ ...base, npcKills: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    );
  });
});
