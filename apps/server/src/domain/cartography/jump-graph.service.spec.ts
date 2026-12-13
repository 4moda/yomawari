import { describe, expect, it } from "vitest";
import { toSystemId, type SystemId } from "../../shared-kernel/system-id.value";
import { createConnection, SelfLoopError } from "./connection.value";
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

// The test map (Tanoo has no connections):
// - stargates: Jita - Perimeter (listed from both sides, as in the SDE) and Perimeter - Urlen
// - Ansiblex: Jita - Urlen (listed from both sides) and Jita - Perimeter (beside the stargate)
const graph = JumpGraph.build(systems, [
  createConnection(jita, perimeter, "stargate"),
  createConnection(perimeter, jita, "stargate"),
  createConnection(perimeter, urlen, "stargate"),
  createConnection(urlen, jita, "jumpBridge"),
  createConnection(jita, urlen, "jumpBridge"),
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

  it("lists the jumps out of a system with their kind, stargate first on the same pair", () => {
    expect(graph.connectionsOf(jita)).toEqual([
      { to: urlen, kind: "jumpBridge" },
      { to: perimeter, kind: "stargate" },
      { to: perimeter, kind: "jumpBridge" },
    ]);
    expect(graph.connectionsOf(jita, { includeJumpBridges: false })).toEqual([
      { to: perimeter, kind: "stargate" },
    ]);
  });

  it("allows a system without connections", () => {
    expect(graph.has(isolated)).toBe(true);
    expect(graph.neighbors(isolated)).toEqual([]);
    expect(graph.connectionsOf(isolated)).toEqual([]);
  });

  it("returns the system data, and all systems sorted by id", () => {
    expect(graph.system(jita).name).toBe("Jita");
    expect(graph.systems().map((s) => s.name)).toEqual(["Tanoo", "Urlen", "Jita", "Perimeter"]);
  });

  it("throws UnknownSystemError when asked about an unknown system", () => {
    const unknown = toSystemId(31000005);

    expect(graph.has(unknown)).toBe(false);
    expect(() => graph.neighbors(unknown)).toThrow(UnknownSystemError);
    expect(() => graph.connectionsOf(unknown)).toThrow(UnknownSystemError);
    expect(() => graph.system(unknown)).toThrow(UnknownSystemError);
  });

  it.each([
    ["to", createConnection(jita, toSystemId(31000005), "jumpBridge")],
    ["from", createConnection(toSystemId(31000005), jita, "stargate")],
  ])("rejects a connection %s an unknown system", (_, connection) => {
    const build = () => JumpGraph.build(systems, [connection]);

    expect(build).toThrow(UnknownSystemError);
    expect(build).toThrow(/31000005/);
  });

  it("rejects a system given twice, naming it", () => {
    const build = () => JumpGraph.build([...systems, system(jita, "Jita")], []);

    expect(build).toThrow(DuplicateSystemError);
    expect(build).toThrow(expect.objectContaining({ systemId: jita }));
  });

  it("does not change when its inputs or results are changed", () => {
    const plain: SolarSystem = { ...system(jita, "Jita"), position2D: { x: 0, y: 0 } };
    const input = [plain, system(perimeter, "Perimeter")];
    const built = JumpGraph.build(input, [createConnection(jita, perimeter, "stargate")]);
    input.pop();
    (built.neighbors(jita) as SystemId[]).push(urlen);

    expect(Object.isFrozen(built)).toBe(true);
    expect(Object.isFrozen(built.system(jita).position2D)).toBe(true);
    expect(built.has(perimeter)).toBe(true);
    expect(built.neighbors(jita)).toEqual([perimeter]);
  });

  it("overlays jump bridges immutably via withJumpBridges and reuses itself when empty", () => {
    const base = JumpGraph.build(systems, [createConnection(jita, perimeter, "stargate")]);

    expect(base.withJumpBridges([])).toBe(base);

    const overlaid = base.withJumpBridges([createConnection(jita, isolated, "jumpBridge")]);

    expect(overlaid).not.toBe(base);
    expect(base.neighbors(jita)).toEqual([perimeter]);
    expect(overlaid.neighbors(jita)).toEqual([isolated, perimeter]);
    expect(overlaid.neighbors(isolated)).toEqual([jita]);
    expect(overlaid.connectionsOf(jita, { includeJumpBridges: false })).toEqual([
      { to: perimeter, kind: "stargate" },
    ]);
  });

  it("preserves existing jump bridges when adding more via withJumpBridges", () => {
    const overlaid = graph.withJumpBridges([createConnection(jita, isolated, "jumpBridge")]);

    expect(graph.neighbors(jita)).toEqual([urlen, perimeter]);
    expect(overlaid.neighbors(jita)).toEqual([isolated, urlen, perimeter]);
  });

  it("rejects non-jumpBridge, self-loop, and unknown-system connections in withJumpBridges", () => {
    expect(() => graph.withJumpBridges([createConnection(jita, isolated, "stargate")])).toThrow(
      RangeError,
    );
    expect(() => graph.withJumpBridges([{ from: jita, to: jita, kind: "jumpBridge" }])).toThrow(
      SelfLoopError,
    );
    expect(() =>
      graph.withJumpBridges([createConnection(jita, toSystemId(31000005), "jumpBridge")]),
    ).toThrow(UnknownSystemError);
  });
});
