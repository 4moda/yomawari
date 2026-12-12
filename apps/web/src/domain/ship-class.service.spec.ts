import { describe, expect, it } from "vitest";
import { shipClass } from "./ship-class.service";

describe("shipClass", () => {
  it("sorts ship groups into small, medium, large and other", () => {
    // Frigate, destroyer, cruiser, battlecruiser, battleship, titan, capsule, industrial, unknown.
    expect([25, 420, 26, 419, 27, 30, 29, 28, null].map(shipClass)).toEqual([
      "small",
      "small",
      "medium",
      "medium",
      "large",
      "large",
      "other",
      "other",
      "other",
    ]);
  });
});
