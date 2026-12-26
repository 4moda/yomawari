import { describe, expect, it } from "vitest";
import { stackPilots } from "./pilot-stack.service";

const systems = new Map([
  [1, { x: 100, y: 100 }],
  [2, { x: 100, y: 110 }],
  [3, { x: 300, y: 100 }],
]);
const pilots = [1, 2, 1, 3, 99].map((systemId, id) => ({ id, systemId }));
const places = (k: number) =>
  stackPilots({ k, unit: 1 }, systems, pilots).map(({ pilot, at, stackIndex }) => [
    pilot.id,
    at.y,
    stackIndex,
  ]);

describe("stackPilots", () => {
  it("stacks the pilots of one system, and leaves out who is not on the map", () => {
    expect(places(10)).toEqual([
      [0, 100, 0],
      [1, 110, 0],
      [2, 100, 1],
      [3, 100, 0],
    ]);
  });

  it("stacks those of systems that are too close at this zoom, too", () => {
    expect(places(1)).toEqual([
      [0, 100, 0],
      [1, 100, 1],
      [2, 100, 2],
      [3, 100, 0],
    ]);
  });
});
