import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { createConnection, type ConnectionKind } from "./connection.value";
import { JumpGraph, UnknownSystemError } from "./jump-graph.service";
import { routeSystems, RoutePlanner, type RouteOptions } from "./route-planner.service";
import { createSolarSystem } from "./solar-system.entity";

/** "1-2 2-3" means system 1 to 2 and system 2 to 3. */
function connections(pairs: string, kind: ConnectionKind) {
  return pairs
    .split(" ")
    .filter((pair) => pair !== "")
    .map((pair) => {
      const [from, to] = pair.split("-").map((id) => toSystemId(Number(id)));
      if (from === undefined || to === undefined) throw new Error(`Bad pair ${pair}`);
      return createConnection(from, to, kind);
    });
}

/** A planner over systems 1..count, joined by stargates and Ansiblex jump bridges. */
function planner(count: number, stargates: string, jumpBridges = ""): RoutePlanner {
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
  return new RoutePlanner(
    JumpGraph.build(systems, [
      ...connections(stargates, "stargate"),
      ...connections(jumpBridges, "jumpBridge"),
    ]),
  );
}

/** The route as text: "-" before a system reached by stargate, "=" by Ansiblex, e.g. "1-2=5". */
function plan(p: RoutePlanner, start: number, end: number, options: RouteOptions = {}) {
  const route = p.plan(toSystemId(start), toSystemId(end), options);
  if (route === null) return null;
  const hops = route.hops.map((hop) => `${hop.kind === "stargate" ? "-" : "="}${String(hop.to)}`);
  return [String(route.start), ...hops].join("");
}

const avoid = (...ids: number[]) => ({ avoid: ids.map(toSystemId) });

describe("RoutePlanner", () => {
  const line = planner(5, "1-2 2-3 3-4 4-5", "1-5");

  it("finds the shortest route, taking an Ansiblex when it is shorter", () => {
    expect(plan(line, 1, 4)).toBe("1=5-4");
  });

  it("leaves out Ansiblex when asked", () => {
    expect(plan(line, 1, 4, { includeJumpBridges: false })).toBe("1-2-3-4");
  });

  it("returns a route without jumps when the start is the end", () => {
    expect(plan(line, 3, 3)).toBe("3");
  });

  it("returns null when the end cannot be reached", () => {
    const islands = planner(3, "1-2");

    expect(plan(islands, 1, 3)).toBeNull();
  });

  describe("avoiding systems", () => {
    const ring = planner(6, "1-2 2-3 3-4 4-5 5-6 6-1");

    it("goes around an avoided system", () => {
      expect(plan(ring, 1, 3, avoid(2))).toBe("1-6-5-4-3");
    });

    it("returns null when every way is avoided", () => {
      expect(plan(ring, 1, 3, avoid(2, 5))).toBeNull();
    });

    it("never avoids the start or the end", () => {
      expect(plan(ring, 1, 3, avoid(1, 3))).toBe("1-2-3");
    });

    it("ignores avoided ids that are not on the map", () => {
      expect(plan(ring, 1, 3, avoid(99))).toBe("1-2-3");
    });
  });

  describe("choosing between routes of the same length", () => {
    it("takes the lowest id at each jump, from the start", () => {
      // 1-2-6-7 and 1-3-4-7: the first jump decides, although 4 is lower than 6.
      const twoWays = planner(7, "1-3 3-4 4-7 1-2 2-6 6-7");

      expect(plan(twoWays, 1, 7)).toBe("1-2-6-7");
      expect(plan(twoWays, 7, 1)).toBe("7-4-3-1");
    });

    it("takes the stargate when an Ansiblex joins the same pair", () => {
      const both = planner(2, "1-2", "1-2");

      expect(plan(both, 1, 2)).toBe("1-2");
    });
  });

  it("lists the systems of a route, start first", () => {
    const route = line.plan(toSystemId(1), toSystemId(4));

    expect(route && routeSystems(route)).toEqual([1, 5, 4]);
    expect(routeSystems({ start: toSystemId(3), hops: [] })).toEqual([3]);
  });

  it("throws UnknownSystemError for an unknown start or end", () => {
    expect(() => plan(line, 99, 1)).toThrow(UnknownSystemError);
    expect(() => plan(line, 1, 99)).toThrow(UnknownSystemError);
  });
});
