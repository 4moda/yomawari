import { serve } from "@hono/node-server";
import { fileURLToPath } from "node:url";
import { StarMapRepository } from "./cartography/infrastructure/star-map.repository";
import { createApp } from "./composition-root";

const port = Number(process.env["PORT"] ?? 3000);
// The committed map by default; STAR_MAP_PATH (when not empty) points to another map file.
const starMapPath =
  process.env["STAR_MAP_PATH"] || fileURLToPath(new URL("../data/star-map.json", import.meta.url));

const loadStart = performance.now();
const starMap = await new StarMapRepository(starMapPath).load().catch((cause: unknown) => {
  throw new Error(
    `Cannot load the star map from ${starMapPath} (set STAR_MAP_PATH or run sde:import)`,
    { cause },
  );
});
console.log(
  `Star map (SDE build ${String(starMap.sdeVersion.buildNumber)}) loaded in ${String(Math.round(performance.now() - loadStart))} ms`,
);

serve({ fetch: createApp(starMap).fetch, port }, (info) => {
  console.log(`yomawari server listening on http://localhost:${String(info.port)}`);
});
