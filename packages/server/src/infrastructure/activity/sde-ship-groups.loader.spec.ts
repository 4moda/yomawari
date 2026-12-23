import { describe, expect, it } from "vitest";
import { SDE_SHIP_GROUPS } from "./sde-ship-groups.loader";

describe("SDE_SHIP_GROUPS", () => {
  it("knows the group of a ship in the committed list, and nothing else", () => {
    expect(SDE_SHIP_GROUPS.get(587)).toBe(25); // Rifter: frigate
    expect(SDE_SHIP_GROUPS.get(670)).toBe(29); // Capsule
    expect(SDE_SHIP_GROUPS.get(35832)).toBeUndefined(); // Astrahus: a structure
  });
});
