// Refreshes apps/server/data/star-map.json from the newest SDE: `yarn workspace @yomawari/server sde:import`.
import { fileURLToPath } from "node:url";
import { SdeClient } from "./cartography/infrastructure/sde.client";
import { convertSde } from "./cartography/infrastructure/sde-map.loader";
import { StarMapRepository } from "./cartography/infrastructure/star-map.repository";

const repository = new StarMapRepository(
  fileURLToPath(new URL("../data/star-map.json", import.meta.url)),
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
  `SDE build ${String(buildNumber)} (${releaseDate}, ${change}): ${String(file.systems.length)} systems, ${String(file.stargates.length)} stargate pairs`,
);
