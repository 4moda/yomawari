import { serve } from "@hono/node-server";
import { fileURLToPath } from "node:url";
import { StarMapRepository } from "./cartography/infrastructure/star-map.repository";
import { createApp } from "./composition-root";

const port = Number(process.env["PORT"] ?? 3000);
// The committed map by default; STAR_MAP_PATH points to another map file.
const starMapPath =
  process.env["STAR_MAP_PATH"] ?? fileURLToPath(new URL("../data/star-map.json", import.meta.url));

const loadStart = performance.now();
const starMap = await new StarMapRepository(starMapPath).load();
console.log(
  `Star map (SDE build ${String(starMap.sdeVersion.buildNumber)}) loaded in ${String(Math.round(performance.now() - loadStart))} ms`,
);

serve({ fetch: createApp(starMap).fetch, port }, (info) => {
  console.log(`yomawari server listening on http://localhost:${String(info.port)}`);
});
