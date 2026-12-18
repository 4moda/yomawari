import type { UniverseFile } from "@yomawari/shared/universe";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { createConnection } from "@yomawari/shared/domain/cartography/connection.value";
import { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import {
  createSdeVersion,
  type SdeVersion,
} from "@yomawari/shared/domain/cartography/sde-version.value";
import { createSolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";

export interface StarMap {
  readonly sdeVersion: SdeVersion;
  readonly graph: JumpGraph;
}

/**
 * Builds the domain map from the universe file. The domain factories throw on a bad value.
 * Regions, constellations and `universeMap` are for the web and are not used here.
 */
export function loadStarMap(file: UniverseFile): StarMap {
  const systems = file.systems.map((s) =>
    createSolarSystem({
      id: toSystemId(s.id),
      name: s.name,
      securityStatus: s.securityStatus,
      regionId: s.regionId,
      constellationId: s.constellationId,
      position: s.position,
      position2D: s.position2D,
    }),
  );
  const connections = file.stargates.map(({ from, to }) =>
    createConnection(toSystemId(from), toSystemId(to), "stargate"),
  );
  return { sdeVersion: createSdeVersion(file.sde), graph: JumpGraph.build(systems, connections) };
}
