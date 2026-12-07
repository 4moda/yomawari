import { describe, expect, it } from "vitest";
import { stepInDirection } from "./arrow-step.service";

const from = { id: 1, x: 0, y: 0 };

describe("stepInDirection", () => {
  it("moves to the nearest system in the arrow's direction", () => {
    const others = [
      { id: 2, x: 100, y: 0 },
      { id: 3, x: 50, y: 10 },
      { id: 4, x: -20, y: 0 },
    ];

    expect(stepInDirection(from, others, "right")).toBe(3);
    expect(stepInDirection(from, others, "left")).toBe(4);
  });

  it("uses screen directions, with y pointing down", () => {
    const others = [
      { id: 2, x: 0, y: -30 },
      { id: 3, x: 0, y: 30 },
    ];

    expect(stepInDirection(from, others, "up")).toBe(2);
    expect(stepInDirection(from, others, "down")).toBe(3);
  });

  it("looks inside a 90° cone: 45° to either side counts, more does not", () => {
    expect(stepInDirection(from, [{ id: 2, x: 40, y: 40 }], "right")).toBe(2);
    expect(stepInDirection(from, [{ id: 2, x: 40, y: 41 }], "right")).toBeNull();
  });

  it("gives a tie to the smaller id, and skips the system it starts from", () => {
    const others = [{ id: 5, x: 30, y: 0 }, { id: 3, x: 30, y: 0 }, { ...from }];

    expect(stepInDirection(from, others, "right")).toBe(3);
  });

  it("stays put when nothing lies that way", () => {
    expect(stepInDirection(from, [{ id: 2, x: 10, y: 0 }], "left")).toBeNull();
    expect(stepInDirection(from, [], "up")).toBeNull();
  });
});
