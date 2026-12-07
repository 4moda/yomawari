// Refreshes data/universe.json from the newest SDE: `yarn workspace @yomawari/server sde:import`.
import { fileURLToPath } from "node:url";
import { SdeClient } from "./cartography/infrastructure/sde.client";
import { convertSde } from "./cartography/infrastructure/sde-map.loader";
import { UniverseFileRepository } from "./cartography/infrastructure/universe-file.repository";

const repository = new UniverseFileRepository(
  fileURLToPath(new URL("../../../data/universe.json", import.meta.url)),
);
const before = await repository.version();
const file = convertSde(await new SdeClient().fetchMapTables());
await repository.save(file);

const { buildNumber, releaseDate } = file.sde;
const change =
  before?.buildNumber === buildNumber
    ? "unchanged"
    : `was ${String(before?.buildNumber ?? "none")}`;
console.log(
  `SDE build ${String(buildNumber)} (${releaseDate}, ${change}): ${String(file.regions.length)} regions, ${String(file.constellations.length)} constellations, ${String(file.systems.length)} systems, ${String(file.stargates.length)} stargate pairs`,
);
