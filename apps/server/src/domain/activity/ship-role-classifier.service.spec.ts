import { describe, expect, it } from "vitest";
import { classifyShipRole } from "./ship-role-classifier.service";

describe("classifyShipRole", () => {
  it("classifies specialist hunter hulls", () => {
    expect(classifyShipRole(541)).toBe("interdictor");
    expect(classifyShipRole(894)).toBe("heavyInterdictor");
    expect(classifyShipRole(898)).toBe("blackOps");
  });

  it("prioritizes cyno when options.hasCyno is true", () => {
    expect(classifyShipRole(833, { hasCyno: true })).toBe("cyno");
    expect(classifyShipRole(898, { hasCyno: true })).toBe("cyno");
    expect(classifyShipRole(0, { hasCyno: true })).toBe("cyno");
    expect(classifyShipRole(833, { hasCyno: false })).toBe("combat");
  });

  it("classifies exploration, mining, and industrial hulls", () => {
    expect(classifyShipRole(830)).toBe("explorer");
    expect(classifyShipRole(1022)).toBe("explorer");

    expect(classifyShipRole(463)).toBe("miner");
    expect(classifyShipRole(543)).toBe("miner");
    expect(classifyShipRole(1283)).toBe("miner");

    expect(classifyShipRole(28)).toBe("industrial");
    expect(classifyShipRole(380)).toBe("industrial");
    expect(classifyShipRole(513)).toBe("industrial");
    expect(classifyShipRole(883)).toBe("industrial");
    expect(classifyShipRole(902)).toBe("industrial");
    expect(classifyShipRole(941)).toBe("industrial");
    expect(classifyShipRole(1202)).toBe("industrial");
  });

  it("classifies capital hulls", () => {
    for (const groupId of [30, 485, 547, 659, 1538, 4594]) {
      expect(classifyShipRole(groupId)).toBe("capital");
    }
  });

  it("classifies general combat hulls", () => {
    for (const groupId of [25, 26, 27, 324, 358, 419, 420, 540, 831, 832, 833, 834, 900, 963]) {
      expect(classifyShipRole(groupId)).toBe("combat");
    }
  });

  it("falls back to unknown for unlisted or invalid group IDs", () => {
    expect(classifyShipRole(29)).toBe("unknown"); // Capsule
    expect(classifyShipRole(31)).toBe("unknown"); // Shuttle
    expect(classifyShipRole(999999)).toBe("unknown");
    expect(classifyShipRole(0)).toBe("unknown");
    expect(classifyShipRole(-541)).toBe("unknown");
    expect(classifyShipRole(541.5)).toBe("unknown");
    expect(classifyShipRole(Number.NaN)).toBe("unknown");
  });
});
