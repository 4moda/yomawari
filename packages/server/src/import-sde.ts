// Refreshes data/universe.json and data/ships.json from the newest SDE: `yarn workspace @yomawari/server sde:import`.
import { fileURLToPath } from "node:url";
import { SdeClient } from "./infrastructure/cartography/sde.client";
import { convertSde } from "./infrastructure/cartography/sde-map.loader";
import { UniverseFileRepository } from "./infrastructure/cartography/universe-file.repository";
import { ShipNameFileRepository } from "./infrastructure/intel/ship-name-file.repository";
import { convertShipNames } from "./infrastructure/intel/ship-name.loader";

const repository = new UniverseFileRepository(
  fileURLToPath(new URL("../../../data/universe.json", import.meta.url)),
);
const shipRepository = new ShipNameFileRepository(
  fileURLToPath(new URL("../../../data/ships.json", import.meta.url)),
);
const before = await repository.versionForImport();
const tables = await new SdeClient().fetchTables();
// Convert both outputs before replacing either one.
const file = convertSde(tables);
const shipFile = convertShipNames(tables);
await repository.save(file);
await shipRepository.save(shipFile);

const { buildNumber, releaseDate } = file.sde;
const change =
  before?.buildNumber === buildNumber
    ? "unchanged"
    : `was ${String(before?.buildNumber ?? "none")}`;
console.log(
  `SDE build ${String(buildNumber)} (${releaseDate}, ${change}): ${String(file.regions.length)} regions, ${String(file.constellations.length)} constellations, ${String(file.systems.length)} systems, ${String(file.stargates.length)} stargate pairs, ${String(shipFile.ships.length)} ships`,
);
