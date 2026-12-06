import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createConnection, type ConnectionKind } from "./connection.value";
import { JumpGraph, UnknownSystemError } from "./jump-graph.service";
import { NeighborhoodFinder } from "./neighborhood-finder.service";
import { createSolarSystem } from "./solar-system.entity";

/** A finder over systems 1..count, joined by [from, to] pairs. */
function finder(
  count: number,
  stargates: [number, number][],
  jumpBridges: [number, number][] = [],
): NeighborhoodFinder {
  const systems = Array.from({ length: count }, (_, i) =>
    createSolarSystem({
      id: toSystemId(i + 1),
      name: `S${String(i + 1)}`,
      securityStatus: -0.5,
      regionId: 1,
      constellationId: 1,
      position: { x: 0, y: 0, z: 0 },
      position2D: { x: 0, y: 0 },
    }),
  );
  const connect =
    (kind: ConnectionKind) =>
    ([from, to]: [number, number]) =>
      createConnection(toSystemId(from), toSystemId(to), kind);
  return new NeighborhoodFinder(
    JumpGraph.build(systems, [
      ...stargates.map(connect("stargate")),
      ...jumpBridges.map(connect("jumpBridge")),
    ]),
  );
}

/** The result as [id, distance] pairs, for short expectations. */
function within(f: NeighborhoodFinder, start: number, maxJumps: number, includeJumpBridges = true) {
  return f
    .within(toSystemId(start), maxJumps, { includeJumpBridges })
    .map(({ systemId, distance }) => [systemId, distance]);
}

const line = finder(5, [
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
]);

describe("NeighborhoodFinder", () => {
  it("returns only the start for 0 jumps", () => {
    expect(within(line, 3, 0)).toEqual([[3, 0]]);
  });

  it("walks a line in both directions", () => {
    expect(within(line, 3, 1)).toEqual([
      [3, 0],
      [2, 1],
      [4, 1],
    ]);
  });

  it("stops at the end of the graph when N is larger", () => {
    expect(within(line, 1, 99)).toEqual([
      [1, 0],
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
    ]);
  });

  it("uses the shorter way around a ring", () => {
    const ring = finder(6, [
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 1],
    ]);

    expect(within(ring, 1, 3)).toEqual([
      [1, 0],
      [2, 1],
      [6, 1],
      [3, 2],
      [5, 2],
      [4, 3],
    ]);
  });

  it("follows every branch of a fork", () => {
    const fork = finder(5, [
      [1, 2],
      [2, 3],
      [2, 4],
      [4, 5],
    ]);

    expect(within(fork, 1, 2)).toEqual([
      [1, 0],
      [2, 1],
      [3, 2],
      [4, 2],
    ]);
  });

  it("takes an Ansiblex shortcut, unless Ansiblex is left out", () => {
    const shortcut = finder(
      5,
      [
        [1, 2],
        [2, 3],
        [3, 4],
        [4, 5],
      ],
      [[1, 5]],
    );

    expect(within(shortcut, 1, 1)).toEqual([
      [1, 0],
      [2, 1],
      [5, 1],
    ]);
    expect(within(shortcut, 1, 1, false)).toEqual([
      [1, 0],
      [2, 1],
    ]);
  });

  it("does not reach a disconnected system", () => {
    const islands = finder(3, [[1, 2]]);

    expect(within(islands, 1, 10)).toEqual([
      [1, 0],
      [2, 1],
    ]);
    expect(within(islands, 3, 10)).toEqual([[3, 0]]);
  });

  it("throws UnknownSystemError for an unknown start", () => {
    expect(() => within(line, 99, 1)).toThrow(UnknownSystemError);
  });

  it.each([-1, 1.5])("rejects %s jumps", (maxJumps) => {
    expect(() => within(line, 1, maxJumps)).toThrow(RangeError);
  });
});
