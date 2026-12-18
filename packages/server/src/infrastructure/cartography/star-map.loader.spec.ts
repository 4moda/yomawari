import { describe, expect, it } from "vitest";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { SelfLoopError } from "@yomawari/shared/domain/cartography/connection.value";
import { UnknownSystemError } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { InvalidSdeVersionError } from "@yomawari/shared/domain/cartography/sde-version.value";
import { InvalidSolarSystemError } from "@yomawari/shared/domain/cartography/solar-system.entity";
import type { UniverseFile, UniverseSystem } from "@yomawari/shared/universe";
import { loadStarMap } from "./star-map.loader";

function system(
  id: number,
  name: string,
  position2D: UniverseSystem["position2D"],
): UniverseSystem {
  return {
    id,
    name,
    regionId: 10000002,
    constellationId: 20000020,
    securityStatus: 0.5,
    securityBand: "high",
    position: { x: 1, y: 2, z: 3 },
    position2D,
    universeMap: position2D && { x: 0, y: 0 },
  };
}

const file: UniverseFile = {
  formatVersion: 2,
  sde: { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" },
  universeMapBox: { width: 10000, height: 10000 },
  regions: [{ id: 10000002, name: "The Forge" }],
  constellations: [{ id: 20000020, name: "Kimotoro", regionId: 10000002 }],
  systems: [
    system(30000142, "Jita", { x: 4, y: 5 }),
    system(30000144, "Perimeter", { x: 6, y: 7 }),
    system(31000005, "Thera", null),
  ],
  stargates: [{ from: 30000142, to: 30000144 }],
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
    expect(graph.system(jita)).not.toHaveProperty("universeMap"); // the web's field stays out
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
    const bad: UniverseFile = { ...file, stargates: [{ from: 30000142, to: 30000001 }] };

    expect(() => loadStarMap(bad)).toThrow(UnknownSystemError);
  });

  it("rejects a stargate from a system to itself", () => {
    const bad: UniverseFile = { ...file, stargates: [{ from: 30000142, to: 30000142 }] };

    expect(() => loadStarMap(bad)).toThrow(SelfLoopError);
  });
});
