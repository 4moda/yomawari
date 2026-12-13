// Refreshes data/universe.json and data/ships.json from the newest SDE: `yarn workspace @yomawari/server sde:import`.
import { fileURLToPath } from "node:url";
import { SdeClient } from "./cartography/infrastructure/sde.client";
import { convertSde } from "./cartography/infrastructure/sde-map.loader";
import { UniverseFileRepository } from "./cartography/infrastructure/universe-file.repository";
import { ShipNameFileRepository } from "./intel/infrastructure/ship-name-file.repository";
import { convertShipNames } from "./intel/infrastructure/ship-name.loader";

const repository = new UniverseFileRepository(
  fileURLToPath(new URL("../../../data/universe.json", import.meta.url)),
);
const shipRepository = new ShipNameFileRepository(
  fileURLToPath(new URL("../../../data/ships.json", import.meta.url)),
);
const before = await repository.version();
const tables = await new SdeClient().fetchTables();
// Both are converted before either is written, so a bad row leaves the two files in step.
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
