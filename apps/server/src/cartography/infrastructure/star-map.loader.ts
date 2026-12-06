import { toSystemId } from "../../shared-kernel/system-id.value";
import { createConnection } from "../domain/connection.value";
import { JumpGraph } from "../domain/jump-graph.service";
import { createSdeVersion, type SdeVersion } from "../domain/sde-version.value";
import { createSolarSystem, type Position, type Position2D } from "../domain/solar-system.entity";

/** One system in the map file. Ids are the SDE ids. */
export interface StarMapSystem {
  readonly id: number;
  readonly name: string;
  readonly securityStatus: number;
  readonly regionId: number;
  readonly constellationId: number;
  readonly position: Position;
  readonly position2D: Position2D | null;
}

/**
 * The map file made from the SDE by `convertSde` (sde-map.loader.ts). Systems are sorted by id;
 * each stargate pair is listed once, smaller id first, sorted.
 */
export interface StarMapFile {
  readonly sde: SdeVersion;
  readonly systems: readonly StarMapSystem[];
  readonly stargates: readonly (readonly [number, number])[];
}

export interface StarMap {
  readonly sdeVersion: SdeVersion;
  readonly graph: JumpGraph;
}

/** Builds the domain map from the map file. The domain factories throw on a bad value. */
export function loadStarMap(file: StarMapFile): StarMap {
  const systems = file.systems.map((system) =>
    createSolarSystem({ ...system, id: toSystemId(system.id) }),
  );
  const connections = file.stargates.map(([from, to]) =>
    createConnection(toSystemId(from), toSystemId(to), "stargate"),
  );
  return { sdeVersion: createSdeVersion(file.sde), graph: JumpGraph.build(systems, connections) };
}
