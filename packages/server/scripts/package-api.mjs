import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const [tag, ...extra] = process.argv.slice(2);
if (extra.length || !/^app-v[0-9]+\.[0-9]+\.[0-9]+(?:-snapshot\.[0-9]+)?$/.test(tag ?? "")) {
  throw new Error("Usage: yarn workspace @yomawari/server package:api app-vX.Y.Z[-snapshot.N]");
}

process.env["NODE_ENV"] = "production";
const root = fileURLToPath(new URL("../", import.meta.url));
const staging = new URL("../dist/aws-api/", import.meta.url);
await mkdir(staging, { recursive: true });

for (const [source, filename, required] of [
  ["src/aws-api-entry.ts", "index.mjs", "websocketHandler"],
  ["src/aws-feed-entry.ts", "feed.mjs", "feed"],
  ["src/aws-static-data-entry.ts", "static-data.mjs", "staticData"],
]) {
  const output = await build({
    root,
    configFile: false,
    envDir: false,
    // Bundle the lockfile-pinned AWS SDK as well as the app; do not rely on Lambda's SDK version.
    ssr: { noExternal: true },
    build: {
      ssr: source,
      target: "node26",
      write: false,
      minify: false,
      rolldownOptions: {
        output: { entryFileNames: filename, codeSplitting: false },
      },
    },
  });

  if (Array.isArray(output) || !("output" in output))
    throw new Error("Expected an API Lambda bundle.");
  const [entry, ...others] = output.output;
  if (!entry || entry.type !== "chunk" || entry.fileName !== filename || others.length)
    throw new Error("Expected one self-contained Lambda module.");
  if (!entry.exports.includes(required)) throw new Error("Missing Lambda ZIP entry.");
  if (entry.code.includes("node:sqlite"))
    throw new Error("SQLite belongs only in the local server.");
  await writeFile(new URL(filename, staging), entry.code);
}
const universe = await readFile(new URL("../../../data/universe.json", import.meta.url), "utf8");
await writeFile(new URL("universe.json", staging), universe.replace(/\r\n/g, "\n"));
await writeFile(new URL("release.txt", staging), `${tag}\n`);

const result = spawnSync(
  "python",
  ["-I", fileURLToPath(new URL("./package-api-zip.py", import.meta.url)), fileURLToPath(staging)],
  { stdio: "inherit" },
);
if (result.error || result.status !== 0) throw new Error("Unable to create the API Lambda ZIP.");
