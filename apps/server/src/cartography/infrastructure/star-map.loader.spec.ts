import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { SelfLoopError } from "../domain/connection.value";
import { UnknownSystemError } from "../domain/jump-graph.service";
import { InvalidSdeVersionError } from "../domain/sde-version.value";
import { InvalidSolarSystemError } from "../domain/solar-system.entity";
import { loadStarMap, type StarMapFile, type StarMapSystem } from "./star-map.loader";

function system(id: number, name: string, position2D: StarMapSystem["position2D"]): StarMapSystem {
  return {
    id,
    name,
    securityStatus: 0.5,
    regionId: 10000002,
    constellationId: 20000020,
    position: { x: 1, y: 2, z: 3 },
    position2D,
  };
}

const file: StarMapFile = {
  sde: { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" },
  systems: [
    system(30000142, "Jita", { x: 4, y: 5 }),
    system(30000144, "Perimeter", { x: 6, y: 7 }),
    system(31000005, "Thera", null),
  ],
  stargates: [[30000142, 30000144]],
};

const jita = toSystemId(30000142);
const perimeter = toSystemId(30000144);
const thera = toSystemId(31000005);

describe("loadStarMap", () => {
  it("builds the SDE version and the jump graph", () => {
    const { sdeVersion, graph } = loadStarMap(file);

    expect(sdeVersion).toEqual(file.sde);
    expect(graph.systems().map((s) => s.name)).toEqual(["Jita", "Perimeter", "Thera"]);
    expect(graph.connectionsOf(jita)).toEqual([{ to: perimeter, kind: "stargate" }]);
    expect(graph.neighbors(perimeter)).toEqual([jita]);
    expect(graph.system(thera).position2D).toBeNull();
  });

  it("rejects a bad SDE version", () => {
    const bad = { ...file, sde: { ...file.sde, buildNumber: 0 } };

    expect(() => loadStarMap(bad)).toThrow(InvalidSdeVersionError);
  });

  it("rejects a bad system", () => {
    const bad = { ...file, systems: [system(30000142, " ", null)] };

    expect(() => loadStarMap(bad)).toThrow(InvalidSolarSystemError);
  });

  it("rejects a system id that is not a positive integer", () => {
    const bad = { ...file, systems: [system(-1, "Jita", null)] };

    expect(() => loadStarMap(bad)).toThrow(RangeError);
  });

  it("rejects a stargate to an unknown system", () => {
    const bad: StarMapFile = { ...file, stargates: [[30000142, 30000001]] };

    expect(() => loadStarMap(bad)).toThrow(UnknownSystemError);
  });

  it("rejects a stargate from a system to itself", () => {
    const bad: StarMapFile = { ...file, stargates: [[30000142, 30000142]] };

    expect(() => loadStarMap(bad)).toThrow(SelfLoopError);
  });
});
