import { describe, expect, it } from "vitest";
import { countByClass, shipClass } from "./ship-class.service";

describe("shipClass", () => {
  it("gives each ship group its bracket", () => {
    expect([25, 420, 26, 419, 27, 30, 29, 28, 463].map((group) => shipClass(group, null))).toEqual([
      "frigate",
      "destroyer",
      "cruiser",
      "battlecruiser",
      "battleship",
      "titan",
      "capsule",
      "industrial",
      "miningbarge",
    ]);
  });

  it("prefers the bracket of the ship type where the game has one", () => {
    // Venture (a frigate) and Pioneer (a destroyer).
    expect(shipClass(25, 32880)).toBe("miningfrigate");
    expect(shipClass(420, 89240)).toBe("miningdestroyer");
  });

  it("is unknown without a known group or type", () => {
    expect(shipClass(null, null)).toBe("unknown");
    expect(shipClass(999999, 587)).toBe("unknown");
  });
});

describe("countByClass", () => {
  it("adds the ships of a class up, most first", () => {
    const ship = (shipGroupId: number | null, count: number) => ({
      shipGroupId,
      shipTypeId: null,
      count,
    });

    expect(countByClass([ship(25, 3), ship(26, 2), ship(null, 1), ship(358, 2)])).toEqual([
      { shipClass: "cruiser", count: 4 },
      { shipClass: "frigate", count: 3 },
      { shipClass: "unknown", count: 1 },
    ]);
  });
});
