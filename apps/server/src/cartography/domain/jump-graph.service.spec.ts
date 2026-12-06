import { describe, expect, it } from "vitest";
import { toSystemId, type SystemId } from "../../shared-kernel/system-id.value";
import { createConnection } from "./connection.value";
import { DuplicateSystemError, JumpGraph, UnknownSystemError } from "./jump-graph.service";
import { createSolarSystem, type SolarSystem } from "./solar-system.entity";

function system(id: SystemId, name: string): SolarSystem {
  return createSolarSystem({
    id,
    name,
    securityStatus: 0.5,
    regionId: 10000002,
    constellationId: 20000020,
    position: { x: 0, y: 0, z: 0 },
    position2D: { x: 0, y: 0 },
  });
}

const jita = toSystemId(30000142);
const perimeter = toSystemId(30000144);
const urlen = toSystemId(30000139);
const isolated = toSystemId(30000001);
const systems = [
  system(jita, "Jita"),
  system(perimeter, "Perimeter"),
  system(urlen, "Urlen"),
  system(isolated, "Tanoo"),
];

// Jita - Perimeter - Urlen by stargate (the first gate listed from both sides),
// plus an Ansiblex Jita - Urlen and a stargate Jita - Perimeter that also has an Ansiblex.
const graph = JumpGraph.build(systems, [
  createConnection(jita, perimeter, "stargate"),
  createConnection(perimeter, jita, "stargate"),
  createConnection(perimeter, urlen, "stargate"),
  createConnection(urlen, jita, "jumpBridge"),
  createConnection(jita, perimeter, "jumpBridge"),
]);

describe("JumpGraph", () => {
  it("finds neighbors in both directions, without duplicates", () => {
    expect(graph.neighbors(jita)).toEqual([urlen, perimeter]);
    expect(graph.neighbors(perimeter)).toEqual([urlen, jita]);
    expect(graph.neighbors(urlen)).toEqual([jita, perimeter]);
  });

  it("leaves out Ansiblex when asked, but keeps a stargate on the same pair", () => {
    const options = { includeJumpBridges: false };

    expect(graph.neighbors(jita, options)).toEqual([perimeter]);
    expect(graph.neighbors(urlen, options)).toEqual([perimeter]);
  });

  it("allows a system without connections", () => {
    expect(graph.has(isolated)).toBe(true);
    expect(graph.neighbors(isolated)).toEqual([]);
  });

  it("returns the system data", () => {
    expect(graph.system(jita).name).toBe("Jita");
  });

  it("throws UnknownSystemError when asked about an unknown system", () => {
    const unknown = toSystemId(31000005);

    expect(graph.has(unknown)).toBe(false);
    expect(() => graph.neighbors(unknown)).toThrow(UnknownSystemError);
    expect(() => graph.system(unknown)).toThrow(UnknownSystemError);
  });

  it("rejects a connection to an unknown system", () => {
    const unknown = toSystemId(31000005);
    const build = () => JumpGraph.build(systems, [createConnection(jita, unknown, "jumpBridge")]);

    expect(build).toThrow(UnknownSystemError);
    expect(build).toThrow(/31000005/);
  });

  it("rejects a system given twice", () => {
    expect(() => JumpGraph.build([...systems, system(jita, "Jita")], [])).toThrow(
      DuplicateSystemError,
    );
  });

  it("is frozen and does not change when the input arrays change", () => {
    const input = [...systems];
    const built = JumpGraph.build(input, []);
    input.pop();

    expect(Object.isFrozen(built)).toBe(true);
    expect(built.has(isolated)).toBe(true);
  });
});
