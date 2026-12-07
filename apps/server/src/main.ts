import { serve } from "@hono/node-server";
import { fileURLToPath } from "node:url";
import { UniverseFileRepository } from "./cartography/infrastructure/universe-file.repository";
import { createApp } from "./composition-root";

const port = Number(process.env["PORT"] ?? 3000);
// The committed universe file by default; UNIVERSE_PATH (when not empty) points to another one.
const universePath =
  process.env["UNIVERSE_PATH"] ||
  fileURLToPath(new URL("../../../data/universe.json", import.meta.url));

const loadStart = performance.now();
const starMap = await new UniverseFileRepository(universePath).load().catch((cause: unknown) => {
  throw new Error(
    `Cannot load the universe file from ${universePath} (set UNIVERSE_PATH or run sde:import)`,
    { cause },
  );
});
console.log(
  `Star map (SDE build ${String(starMap.sdeVersion.buildNumber)}) loaded in ${String(Math.round(performance.now() - loadStart))} ms`,
);

serve({ fetch: createApp(starMap).fetch, port }, (info) => {
  console.log(`yomawari server listening on http://localhost:${String(info.port)}`);
});
