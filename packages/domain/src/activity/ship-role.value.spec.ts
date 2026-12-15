import { describe, expect, it } from "vitest";
import { isShipRole, SHIP_ROLES } from "./ship-role.value";

describe("ShipRole", () => {
  it("lists all defined ship roles and recognizes each of them", () => {
    expect(SHIP_ROLES).toEqual([
      "explorer",
      "miner",
      "industrial",
      "combat",
      "interdictor",
      "heavyInterdictor",
      "blackOps",
      "cyno",
      "capital",
      "unknown",
    ]);
    for (const role of SHIP_ROLES) {
      expect(isShipRole(role)).toBe(true);
    }
  });

  it("rejects unrecognized role names", () => {
    expect(isShipRole("")).toBe(false);
    expect(isShipRole("titan")).toBe(false);
    expect(isShipRole("Combat")).toBe(false);
  });
});
