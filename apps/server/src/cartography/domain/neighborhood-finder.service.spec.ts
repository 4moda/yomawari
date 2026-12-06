import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createConnection, type ConnectionKind } from "./connection.value";
import { JumpGraph, UnknownSystemError } from "./jump-graph.service";
import { NeighborhoodFinder } from "./neighborhood-finder.service";
import { createSolarSystem } from "./solar-system.entity";

/** "1-2 2-3" means system 1 to 2 and system 2 to 3. */
function connections(pairs: string, kind: ConnectionKind) {
  return pairs
    .split(" ")
    .filter((pair) => pair !== "")
    .map((pair) => {
      const ids = pair.split("-").map((id) => toSystemId(Number(id)));
      const [from, to] = ids;
      if (ids.length !== 2 || from === undefined || to === undefined) {
        throw new Error(`Bad pair ${pair}`);
      }
      return createConnection(from, to, kind);
    });
}

/** A finder over systems 1..count, joined by stargates and Ansiblex jump bridges. */
function finder(count: number, stargates: string, jumpBridges = ""): NeighborhoodFinder {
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
  return new NeighborhoodFinder(
    JumpGraph.build(systems, [
      ...connections(stargates, "stargate"),
      ...connections(jumpBridges, "jumpBridge"),
    ]),
  );
}

/** The result as "id:distance" in order, e.g. "3:0 2:1 4:1". */
function within(
  f: NeighborhoodFinder,
  starts: number[],
  maxJumps: number,
  includeJumpBridges = true,
) {
  return f
    .within(starts.map(toSystemId), maxJumps, { includeJumpBridges })
    .map(({ systemId, distance }) => `${String(systemId)}:${String(distance)}`)
    .join(" ");
}

const line = finder(5, "1-2 2-3 3-4 4-5");

describe("NeighborhoodFinder", () => {
  it("returns only the start for 0 jumps", () => {
    expect(within(line, [3], 0)).toBe("3:0");
  });

  it("walks a line in both directions", () => {
    expect(within(line, [3], 1)).toBe("3:0 2:1 4:1");
  });

  it("stops at the end of the graph when N is larger", () => {
    expect(within(line, [1], 99)).toBe("1:0 2:1 3:2 4:3 5:4");
  });

  it("uses the shorter way around a ring", () => {
    const ring = finder(6, "1-2 2-3 3-4 4-5 5-6 6-1");

    expect(within(ring, [1], 3)).toBe("1:0 2:1 6:1 3:2 5:2 4:3");
  });

  it("follows every branch of a fork", () => {
    const fork = finder(5, "1-2 2-3 2-4 4-5");

    expect(within(fork, [1], 2)).toBe("1:0 2:1 3:2 4:2");
  });

  it("takes an Ansiblex shortcut, unless Ansiblex is left out", () => {
    const shortcut = finder(5, "1-2 2-3 3-4 4-5", "1-5");

    expect(within(shortcut, [1], 1)).toBe("1:0 2:1 5:1");
    expect(within(shortcut, [1], 2, false)).toBe("1:0 2:1 3:2");
  });

  it("does not reach a disconnected system", () => {
    const islands = finder(3, "1-2");

    expect(within(islands, [1], 10)).toBe("1:0 2:1");
    expect(within(islands, [3], 10)).toBe("3:0");
  });

  describe("with several starts (a route)", () => {
    it("measures each system from the nearest start", () => {
      const longLine = finder(7, "1-2 2-3 3-4 4-5 5-6 6-7");

      expect(within(longLine, [2, 6], 1)).toBe("2:0 6:0 1:1 3:1 5:1 7:1");
    });

    it("counts a system in two overlapping rings once, at its shorter distance", () => {
      expect(within(line, [1, 4], 2)).toBe("1:0 4:0 2:1 3:1 5:1");
    });

    it("accepts the same start twice", () => {
      expect(within(line, [3, 3], 0)).toBe("3:0");
    });
  });

  it("throws UnknownSystemError for an unknown start", () => {
    expect(() => within(line, [1, 99], 1)).toThrow(UnknownSystemError);
  });

  it("rejects an empty list of starts", () => {
    expect(() => within(line, [], 1)).toThrow(RangeError);
  });

  it.each([-1, 1.5])("rejects %s jumps", (maxJumps) => {
    expect(() => within(line, [1], maxJumps)).toThrow(RangeError);
  });

  it("rejects a malformed pair in the fixture", () => {
    expect(() => connections("1-2-3", "stargate")).toThrow(/Bad pair/);
  });
});
