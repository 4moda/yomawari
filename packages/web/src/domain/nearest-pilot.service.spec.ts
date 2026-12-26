import { describe, expect, it } from "vitest";
import { nearestPilots, pilotsWithin } from "./nearest-pilot.service";

const first = {
  characterId: 1,
  name: "First",
  distances: new Map([
    [10, 0],
    [11, 1],
    [12, 2],
  ]),
};
const second = {
  characterId: 2,
  name: "Second",
  distances: new Map([
    [12, 0],
    [11, 1],
    [13, 1],
  ]),
};

describe("nearestPilots", () => {
  it("names who is nearest to each system, the first of equals", () => {
    const nearest = nearestPilots([first, second]);
    expect([...nearest].map(([id, { name, jumps }]) => [id, name, jumps])).toEqual([
      [10, "First", 0],
      [11, "First", 1],
      [12, "Second", 0],
      [13, "Second", 1],
    ]);
    expect(nearestPilots([]).size).toBe(0);
  });
});

describe("pilotsWithin", () => {
  it("lists everyone near enough, the nearest first", () => {
    const names = (systemId: number, maxJumps: number) =>
      pilotsWithin([first, second], systemId, maxJumps).map(({ name }) => name);
    expect(names(12, 2)).toEqual(["Second", "First"]);
    expect(names(12, 1)).toEqual(["Second"]);
    expect(names(13, 5)).toEqual(["Second"]);
    expect(names(99, 5)).toEqual([]);
  });
});
